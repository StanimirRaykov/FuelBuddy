import { formatKm } from '../../lib/format'

const DAY_MS = 24 * 60 * 60 * 1000

export const DEFAULT_OIL_INTERVAL_KM = 15000
export const DEFAULT_OIL_INTERVAL_MONTHS = 12
export const SOON_KM = 1000
export const SOON_DAYS = 30

// Adds calendar months, clamping to the month's last day (31 Jan + 1 month = 28/29 Feb).
export const addMonths = (value, months) => {
  const date = new Date(value)
  const day = date.getDate()
  date.setMonth(date.getMonth() + months)
  if (date.getDate() !== day) date.setDate(0)
  return date
}

const formatDay = (value) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(value))

/**
 * Works out when a car's next oil change is due: whichever comes first of
 * last change odometer + interval km, or last change date + interval months.
 * The current odometer is the highest reading across fills and oil changes,
 * so the status moves forward every time a fill is logged.
 */
export function getOilStatus({ car, oilChanges, refills, now = new Date() }) {
  const history = oilChanges
    .filter((change) => change.car_id === car.id)
    .sort((left, right) => new Date(right.changed_at) - new Date(left.changed_at))

  const readings = [
    ...refills.filter((refill) => refill.car_id === car.id).map((refill) => Number(refill.odometer_km)),
    ...history.map((change) => Number(change.odometer_km)),
  ].filter((reading) => Number.isFinite(reading))

  const currentOdometer = readings.length > 0 ? Math.max(...readings) : null
  const intervalKm = Number(car.oil_interval_km) || DEFAULT_OIL_INTERVAL_KM
  const intervalMonths = Number(car.oil_interval_months) || DEFAULT_OIL_INTERVAL_MONTHS
  const last = history[0] ?? null

  if (!last) {
    return { state: 'none', history, last, currentOdometer, intervalKm, intervalMonths }
  }

  const dueKm = Number(last.odometer_km) + intervalKm
  const dueDate = addMonths(last.changed_at, intervalMonths)
  const kmLeft = currentOdometer === null ? null : dueKm - currentOdometer
  const daysLeft = Math.ceil((dueDate.getTime() - now.getTime()) / DAY_MS)

  const overdue = (kmLeft !== null && kmLeft <= 0) || daysLeft <= 0
  const soon = !overdue && ((kmLeft !== null && kmLeft <= SOON_KM) || daysLeft <= SOON_DAYS)

  return {
    state: overdue ? 'overdue' : soon ? 'soon' : 'ok',
    history,
    last,
    currentOdometer,
    intervalKm,
    intervalMonths,
    dueKm,
    dueDate,
    kmLeft,
    daysLeft,
  }
}

/** One plain sentence for the status, used in the Oil tab and the warning panel. */
export function describeOilStatus(status) {
  if (!status || status.state === 'none') {
    return 'No oil change logged yet'
  }

  const { kmLeft, daysLeft, dueDate } = status

  if (status.state === 'overdue') {
    if (kmLeft !== null && kmLeft <= 0) {
      return `Oil change overdue by ${formatKm(Math.abs(kmLeft))}`
    }
    return `Oil change overdue since ${formatDay(dueDate)}`
  }

  const kmPart = kmLeft !== null ? `in ${formatKm(kmLeft)} or ` : ''
  const dayPart = daysLeft <= SOON_DAYS
    ? `within ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`
    : `by ${formatDay(dueDate)}`

  return `Next oil change ${kmPart}${dayPart}`
}

export { formatDay }
