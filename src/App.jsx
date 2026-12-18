import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import {
  formatCurrency,
  formatDate,
  formatKm,
  formatNumber,
  formatShortDate,
  getDefaultDateTime,
} from './lib/format'
import {
  ConfirmDialog,
  IconDelete,
  IconEdit,
  IconMoon,
  IconPlus,
  IconSun,
  Modal,
} from './components/ui'
import { OilChangeModal, OilTab, OilWarning } from './features/oil/OilTab'
import {
  DEFAULT_OIL_INTERVAL_KM,
  DEFAULT_OIL_INTERVAL_MONTHS,
  getOilStatus,
} from './features/oil/oilStatus'
import { ReceiptScanner } from './features/receipts/ReceiptScanner'
import { lessonsFrom } from './features/receipts/parseReceipt'
import { savePatterns } from './features/receipts/learnPatterns'
import { SiriPanel } from './features/siri/SiriPanel'

const appTitle = import.meta.env.VITE_APP_TITLE || 'FuelBuddy'

const authInitialState = {
  email: '',
  password: '',
}

const FUEL_TYPES = ['Petrol', 'Diesel', 'LPG']

const carInitialState = {
  name: '',
  make: '',
  model: '',
  tankCapacity: '',
  fuelType: '',
  oilIntervalKm: String(DEFAULT_OIL_INTERVAL_KM),
  oilIntervalMonths: String(DEFAULT_OIL_INTERVAL_MONTHS),
}

// The oil interval columns only exist after migration 001, so leave them out until then.
const carPayloadFromForm = (form, includeOil) => ({
  name: form.name.trim(),
  make: form.make.trim() || null,
  model: form.model.trim() || null,
  tank_capacity_liters: form.tankCapacity ? Number(form.tankCapacity) : null,
  fuel_type: form.fuelType || null,
  ...(includeOil
    ? {
        oil_interval_km: Number(form.oilIntervalKm) || DEFAULT_OIL_INTERVAL_KM,
        oil_interval_months: Number(form.oilIntervalMonths) || DEFAULT_OIL_INTERVAL_MONTHS,
      }
    : {}),
})


const refillInitialState = {
  carId: '',
  odometer: '',
  fuelPrice: '',
  fuelAmount: '',
  fillToTop: true,
  fuelGrade: '',
  filledAt: getDefaultDateTime(),
}


const calculateRefillSummaries = (refills) => {
  const ordered = [...refills].sort((left, right) => {
    const odometerDifference = Number(left.odometer_km) - Number(right.odometer_km)

    if (odometerDifference !== 0) {
      return odometerDifference
    }

    return new Date(left.filled_at) - new Date(right.filled_at)
  })

  let lastFullOdometer = null
  let litersSinceLastFull = 0

  return ordered.map((refill) => {
    const liters = Number(refill.fuel_amount_liters)
    const price = Number(refill.fuel_price)
    const summary = {
      ...refill,
      totalCost: liters * price,
      cycleFuelLiters: null,
      distanceKm: null,
      economyLPer100Km: null,
    }

    litersSinceLastFull += liters

    if (refill.fill_to_top) {
      if (lastFullOdometer !== null) {
        const distanceKm = Number(refill.odometer_km) - lastFullOdometer

        if (distanceKm > 0) {
          summary.distanceKm = distanceKm
          summary.cycleFuelLiters = litersSinceLastFull
          summary.economyLPer100Km = (litersSinceLastFull / distanceKm) * 100
        }
      }

      lastFullOdometer = Number(refill.odometer_km)
      litersSinceLastFull = 0
    }

    return summary
  })
}

const buildCarMetrics = (cars, refills) =>
  cars.reduce((metrics, car) => {
    const carRefills = refills.filter((refill) => refill.car_id === car.id)
    const summaries = calculateRefillSummaries(carRefills)
    const completedCycles = summaries.filter(
      (summary) => summary.economyLPer100Km !== null && summary.distanceKm !== null,
    )

    const totalCycleFuel = completedCycles.reduce(
      (sum, summary) => sum + Number(summary.cycleFuelLiters),
      0,
    )
    const totalCycleDistance = completedCycles.reduce(
      (sum, summary) => sum + Number(summary.distanceKm),
      0,
    )
    const latestRefill = [...summaries].sort(
      (left, right) => new Date(right.filled_at) - new Date(left.filled_at),
    )[0]

    metrics[car.id] = {
      summaries,
      latestRefill,
      totalSpent: summaries.reduce((sum, summary) => sum + Number(summary.totalCost), 0),
      averageEconomy:
        totalCycleDistance > 0 ? (totalCycleFuel / totalCycleDistance) * 100 : null,
      lastEconomy:
        completedCycles.length > 0
          ? completedCycles[completedCycles.length - 1].economyLPer100Km
          : null,
    }

    return metrics
  }, {})

const getInitialDarkMode = () => {
  try {
    const stored = localStorage.getItem('fuelbuddy-dark')
    if (stored !== null) return stored === 'true'
  } catch { /* ignore */ }
  return typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

const GAUGE_MAX = 15
const GAUGE_SEGMENTS = 20

const economyTone = (value) => {
  if (value <= 6.5) return 'good'
  if (value <= 9) return 'steady'
  return 'heavy'
}


function EconomyGauge({ value, size = 'md', showLabel = true }) {
  const filled = value !== null
    ? Math.min(Math.max(0, Math.round((value / GAUGE_MAX) * GAUGE_SEGMENTS)), GAUGE_SEGMENTS)
    : 0
  const tone = value !== null ? economyTone(value) : 'none'

  return (
    <div
      className={`economy-gauge economy-gauge--${size} economy-gauge--${tone}`}
      role="img"
      aria-label={value !== null ? `${value.toFixed(1)} L/100km` : 'No consumption data'}
    >
      <div className="gauge-segments">
        {Array.from({ length: GAUGE_SEGMENTS }, (_, i) => (
          <span key={i} className={i < filled ? 'gauge-seg gauge-seg--filled' : 'gauge-seg'} />
        ))}
      </div>
      {showLabel && value !== null && (
        <span className="gauge-label">
          {value.toFixed(1)}<span className="gauge-unit"> L/100km</span>
        </span>
      )}
    </div>
  )
}

function useElementWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}

const smoothPath = (points) =>
  points.reduce((path, [px, py], i) => {
    if (i === 0) return `M${px},${py}`
    const [qx, qy] = points[i - 1]
    const mx = (qx + px) / 2
    return `${path} C${mx},${qy} ${mx},${py} ${px},${py}`
  }, '')

function ConsumptionChart({ cycles, average }) {
  const [ref, width] = useElementWidth()
  const height = 220
  const hasTrend = cycles.length >= 2

  let chart = null

  if (hasTrend && width > 0) {
    const pad = { top: 12, right: 12, bottom: 28, left: 40 }
    const innerW = width - pad.left - pad.right
    const innerH = height - pad.top - pad.bottom
    const values = cycles.map((cycle) => cycle.economyLPer100Km)
    const lo = Math.min(...values, average ?? Infinity)
    const hi = Math.max(...values, average ?? -Infinity)
    const rawStep = Math.max(hi - lo, 1) / 3
    const magnitude = 10 ** Math.floor(Math.log10(rawStep))
    const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rawStep)
    const min = Math.max(0, Math.floor(lo / step) * step)
    const max = Math.ceil(hi / step) * step
    const ticks = Array.from(
      { length: Math.round((max - min) / step) + 1 },
      (_, i) => min + i * step,
    )
    const tickDigits = step % 1 === 0 ? 0 : 1

    const x = (i) => pad.left + (i * innerW) / (cycles.length - 1)
    const y = (v) => pad.top + (1 - (v - min) / (max - min)) * innerH
    const points = cycles.map((cycle, i) => [x(i), y(cycle.economyLPer100Km)])
    const line = smoothPath(points)
    const baseline = pad.top + innerH
    const area = `${line} L${points[points.length - 1][0]},${baseline} L${points[0][0]},${baseline} Z`

    const last = cycles.length - 1
    const labelIndexes = [...new Set([0, Math.round(last / 2), last])]
      .filter((i) => cycles.length >= 5 || i === 0 || i === last)

    chart = (
      <svg width={width} height={height} role="img"
           aria-label={`Consumption over ${cycles.length} cycles`}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="chart-grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
            <text className="chart-tick" x={pad.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">
              {tick.toFixed(tickDigits)}
            </text>
          </g>
        ))}
        {labelIndexes.map((i) => (
          <text key={i} className="chart-tick" x={x(i)} y={height - 8}
                textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}>
            {formatShortDate(cycles[i].filled_at)}
          </text>
        ))}
        <path className="chart-area" d={area} />
        {average !== null && (
          <line className="chart-avg" x1={pad.left} x2={width - pad.right} y1={y(average)} y2={y(average)} />
        )}
        <path className="chart-line" d={line} />
        {points.map(([px, py], i) => (
          <circle key={cycles[i].id} cx={px} cy={py} r={i === last ? 4.5 : 3}
                  className={i === last ? 'chart-point chart-point--last' : 'chart-point'}>
            <title>{`${formatShortDate(cycles[i].filled_at)} · ${cycles[i].economyLPer100Km.toFixed(1)} L/100km`}</title>
          </circle>
        ))}
      </svg>
    )
  }

  return (
    <div className={hasTrend ? 'chart' : 'chart chart--empty'} ref={ref}>
      {hasTrend ? chart : (
        <p className="chart-empty">The trend appears after two full-to-full cycles</p>
      )}
    </div>
  )
}


function AppNav({ title, darkMode, onToggleDark, session, onSignOut, busyAction, onOpenProfile }) {
  const initials = session
    ? (session.user.email ?? 'U').slice(0, 2).toUpperCase()
    : null

  return (
    <header className="app-nav">
      <div className="nav-inner">
        <span className="nav-brand">
          <svg className="nav-mark" width="12" height="14" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">
            <path d="M7 0C7 0 1 8.2 1 11.5C1 14.04 3.686 16 7 16C10.314 16 13 14.04 13 11.5C13 8.2 7 0 7 0Z"/>
          </svg>
          {title}
        </span>
        <div className="nav-actions">
          {session && (
            <span className="nav-email" title={session.user.email}>
              {session.user.email}
            </span>
          )}
          <button
            type="button"
            className="icon-button"
            onClick={onToggleDark}
            aria-label={darkMode ? 'Switch to day mode' : 'Switch to night mode'}
            title={darkMode ? 'Day mode' : 'Night mode'}
          >
            {darkMode ? <IconSun /> : <IconMoon />}
          </button>
          {session && (
            <>
              <button
                type="button"
                className="icon-button icon-button--wide"
                onClick={onOpenProfile}
                aria-label="Profile settings"
                title="Profile settings"
              >
                {initials}
              </button>
              <button
                type="button"
                className="secondary-button nav-signout"
                onClick={onSignOut}
                disabled={Boolean(busyAction)}
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  )
}

function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [authMode, setAuthMode] = useState('signIn')
  const [authForm, setAuthForm] = useState(authInitialState)
  const [carForm, setCarForm] = useState(carInitialState)
  const [refillForm, setRefillForm] = useState(refillInitialState)
  const [cars, setCars] = useState([])
  const [refills, setRefills] = useState([])
  const [selectedCarId, setSelectedCarId] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [notice, setNotice] = useState(null)
  const [darkMode, setDarkMode] = useState(getInitialDarkMode)
  const [showAddCar, setShowAddCar] = useState(false)
  const [showAddRefill, setShowAddRefill] = useState(false)
  const [editCar, setEditCar] = useState(null)
  const [editRefill, setEditRefill] = useState(null)
  const [showProfile, setShowProfile] = useState(false)
  const [profile, setProfile] = useState(null)
  const [profileForm, setProfileForm] = useState({ displayName: '', newPassword: '' })
  const [confirmDialog, setConfirmDialog] = useState(null)
  const [oilChanges, setOilChanges] = useState([])
  const [oilAvailable, setOilAvailable] = useState(true)
  const [oilEditor, setOilEditor] = useState(null)
  const [activeTab, setActiveTab] = useState('fuel')
  const [receiptScan, setReceiptScan] = useState(null)

  const toggleDark = () =>
    setDarkMode((prev) => {
      const next = !prev
      document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light')
      try {
        localStorage.setItem('fuelbuddy-dark', String(next))
      } catch { /* ignore */ }
      return next
    })

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return undefined
    }

    let mounted = true

    const loadSession = async () => {
      const { data, error } = await supabase.auth.getSession()

      if (!mounted) {
        return
      }

      if (error) {
        setNotice({ type: 'error', text: error.message })
        setLoading(false)
        return
      }

      setSession(data.session)
      setLoading(false)
    }

    loadSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!session || !supabase) {
      return
    }

    const loadData = async () => {
      setBusyAction('Loading your garage…')

      const [
        { data: carsData, error: carsError },
        { data: refillsData, error: refillsError },
        { data: profileData },
        { data: oilData, error: oilError },
      ] = await Promise.all([
        supabase.from('cars').select('*').order('created_at', { ascending: false }),
        supabase.from('refills').select('*').order('filled_at', { ascending: false }),
        supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle(),
        supabase.from('oil_changes').select('*').order('changed_at', { ascending: false }),
      ])

      if (carsError) {
        setNotice({ type: 'error', text: carsError.message })
        setBusyAction('')
        return
      }

      if (refillsError) {
        setNotice({ type: 'error', text: refillsError.message })
        setBusyAction('')
        return
      }

      setCars(carsData)
      setRefills(refillsData)
      // Oil tracking needs migration 001; without it the rest of the app still works.
      setOilAvailable(!oilError)
      setOilChanges(oilError ? [] : oilData)
      if (profileData) {
        setProfile(profileData)
        setProfileForm((f) => ({ ...f, displayName: profileData.display_name ?? '' }))
      }
      setSelectedCarId((currentValue) => {
        if (currentValue && carsData.some((car) => car.id === currentValue)) {
          return currentValue
        }

        return carsData[0]?.id ?? ''
      })
      setBusyAction('')
    }

    loadData()
  }, [session])

  const carMetrics = useMemo(() => buildCarMetrics(cars, refills), [cars, refills])
  const totalSpend = useMemo(
    () => Object.values(carMetrics).reduce((sum, m) => sum + m.totalSpent, 0),
    [carMetrics],
  )
  const totalLitres = useMemo(
    () => refills.reduce((sum, r) => sum + Number(r.fuel_amount_liters), 0),
    [refills],
  )
  const avgFuelPrice = useMemo(() => {
    if (totalLitres === 0) return null
    const weightedSum = refills.reduce(
      (sum, r) => sum + Number(r.fuel_price) * Number(r.fuel_amount_liters),
      0,
    )
    return weightedSum / totalLitres
  }, [refills, totalLitres])
  const selectedCar = cars.find((car) => car.id === selectedCarId) ?? null
  const selectedCarStats = selectedCar ? carMetrics[selectedCar.id] : null
  const selectedCarHistory = selectedCarStats
    ? [...selectedCarStats.summaries].sort(
        (left, right) => new Date(right.filled_at) - new Date(left.filled_at),
      )
    : []

  const handleAuthSubmit = async (event) => {
    event.preventDefault()

    if (!supabase) {
      return
    }

    setBusyAction(authMode === 'signIn' ? 'Signing in…' : 'Creating account…')
    setNotice(null)

    const credentials = {
      email: authForm.email.trim(),
      password: authForm.password,
    }

    const { error } =
      authMode === 'signIn'
        ? await supabase.auth.signInWithPassword(credentials)
        : await supabase.auth.signUp(credentials)

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setAuthForm(authInitialState)
    setNotice({
      type: 'success',
      text:
        authMode === 'signIn'
          ? 'Signed in'
          : 'Account created. If email confirmation is enabled, check your inbox.',
    })
    setBusyAction('')
  }

  const handleSignOut = async () => {
    if (!supabase) {
      return
    }

    setBusyAction('Signing out…')
    setNotice(null)

    const { error } = await supabase.auth.signOut()

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setCars([])
    setRefills([])
    setSelectedCarId('')
    setBusyAction('')
  }

  const handleAddCar = async (event) => {
    event.preventDefault()

    if (!session || !supabase) {
      return
    }

    setBusyAction('Saving car…')
    setNotice(null)

    const carPayload = {
      user_id: session.user.id,
      ...carPayloadFromForm(carForm, oilAvailable),
    }

    const { data, error } = await supabase
      .from('cars')
      .insert(carPayload)
      .select('*')
      .single()

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setCars((currentValue) => [data, ...currentValue])
    setSelectedCarId(data.id)
    setCarForm(carInitialState)
    setNotice({ type: 'success', text: `${data.name} added to your garage` })
    setShowAddCar(false)
    setBusyAction('')
  }

  const handleAddRefill = async (event) => {
    event.preventDefault()

    if (!session || !supabase) {
      return
    }

    const carId = refillForm.carId || selectedCarId

    if (!carId) {
      setNotice({ type: 'error', text: 'Add a car before logging fills' })
      return
    }

    const latestCarOdometer = refills
      .filter((refill) => refill.car_id === carId)
      .reduce((highestOdometer, refill) => {
        const currentOdometer = Number(refill.odometer_km)
        return currentOdometer > highestOdometer ? currentOdometer : highestOdometer
      }, 0)

    if (
      latestCarOdometer > 0 &&
      Number(refillForm.odometer) <= Number(latestCarOdometer)
    ) {
      setNotice({
        type: 'error',
        text: `Odometer must be greater than the latest saved value (${formatKm(latestCarOdometer)})`,
      })
      return
    }

    setBusyAction('Saving fill…')
    setNotice(null)

    const refillPayload = {
      user_id: session.user.id,
      car_id: carId,
      odometer_km: Number(refillForm.odometer),
      fuel_price: Number(refillForm.fuelPrice),
      fuel_amount_liters: Number(refillForm.fuelAmount),
      fill_to_top: refillForm.fillToTop,
      filled_at: new Date(refillForm.filledAt).toISOString(),
      ...(refillForm.fuelGrade.trim() ? { fuel_grade: refillForm.fuelGrade.trim() } : {}),
    }

    const { data, error } = await supabase
      .from('refills')
      .insert(refillPayload)
      .select('*')
      .single()

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setRefills((currentValue) => [data, ...currentValue])

    if (receiptScan) {
      // Teach the parser which receipt lines held the values the user confirmed.
      const litres = Number(refillForm.fuelAmount)
      const price = Number(refillForm.fuelPrice)
      const scannedTotal = receiptScan.parsed.total
      const total = scannedTotal && Math.abs(litres * price - scannedTotal) / scannedTotal < 0.02
        ? scannedTotal
        : Number((litres * price).toFixed(2))
      savePatterns(supabase, {
        userId: session.user.id,
        station: receiptScan.parsed.station,
        lessons: lessonsFrom(receiptScan.parsed, { litres, price, total }),
        known: receiptScan.known,
      }).catch(() => {})
      setReceiptScan(null)
    }
    setSelectedCarId(carId)
    setRefillForm({
      ...refillInitialState,
      carId,
      filledAt: getDefaultDateTime(),
    })
    setNotice({ type: 'success', text: 'Fill saved' })
    setShowAddRefill(false)
    setBusyAction('')
  }

  const handleUpdateCar = async (event) => {
    event.preventDefault()
    if (!session || !supabase || !editCar) return

    setBusyAction('Saving changes…')
    setNotice(null)

    const { data, error } = await supabase
      .from('cars')
      .update(carPayloadFromForm(carForm, oilAvailable))
      .eq('id', editCar.id)
      .select('*')
      .single()

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setCars((current) => current.map((c) => (c.id === data.id ? data : c)))
    setEditCar(null)
    setCarForm(carInitialState)
    setNotice({ type: 'success', text: `${data.name} updated` })
    setBusyAction('')
  }

  const handleDeleteCar = async (car) => {
    setConfirmDialog({
      message: `Delete "${car.name}"?`,
      detail: 'This will permanently delete the car and all its fill history.',
      confirmLabel: 'Delete',
      onConfirm: async () => {
        setConfirmDialog(null)
        if (!session || !supabase) return
        setBusyAction('Deleting car…')
        setNotice(null)
        await supabase.from('refills').delete().eq('car_id', car.id)
        const { error } = await supabase.from('cars').delete().eq('id', car.id)
        if (error) { setNotice({ type: 'error', text: error.message }); setBusyAction(''); return }
        setCars((current) => current.filter((c) => c.id !== car.id))
        setRefills((current) => current.filter((r) => r.car_id !== car.id))
        setOilChanges((current) => current.filter((o) => o.car_id !== car.id))
        setSelectedCarId((current) => (current === car.id ? '' : current))
        setNotice({ type: 'success', text: `${car.name} deleted` })
        setBusyAction('')
      },
    })
  }

  const applyReceipt = (parsed, known) => {
    setReceiptScan({ parsed, known })
    setRefillForm((current) => ({
      ...current,
      fuelAmount: parsed.litres !== null ? String(parsed.litres) : current.fuelAmount,
      fuelPrice: parsed.price !== null ? String(parsed.price) : current.fuelPrice,
      filledAt: parsed.filledAt ?? current.filledAt,
      fuelGrade: parsed.fuelGrade ?? current.fuelGrade,
    }))
  }

  const closeAddRefill = () => {
    setShowAddRefill(false)
    setReceiptScan(null)
  }

  const fromReceipt = (field) =>
    receiptScan && receiptScan.parsed[field] !== null && receiptScan.parsed[field] !== undefined
      ? <span className="field-source">from receipt</span>
      : null

  const handleUpdateRefill = async (event) => {
    event.preventDefault()
    if (!session || !supabase || !editRefill) return

    setBusyAction('Saving changes…')
    setNotice(null)

    const { data, error } = await supabase
      .from('refills')
      .update({
        odometer_km: Number(refillForm.odometer),
        fuel_price: Number(refillForm.fuelPrice),
        fuel_amount_liters: Number(refillForm.fuelAmount),
        fill_to_top: refillForm.fillToTop,
        filled_at: new Date(refillForm.filledAt).toISOString(),
        ...(refillForm.fuelGrade.trim() || editRefill.fuel_grade
          ? { fuel_grade: refillForm.fuelGrade.trim() || null }
          : {}),
      })
      .eq('id', editRefill.id)
      .select('*')
      .single()

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setRefills((current) => current.map((r) => (r.id === data.id ? data : r)))
    setEditRefill(null)
    setRefillForm({ ...refillInitialState, filledAt: getDefaultDateTime() })
    setNotice({ type: 'success', text: 'Fill updated' })
    setBusyAction('')
  }

  const handleDeleteRefill = async (refill) => {
    setConfirmDialog({
      message: 'Delete this fill?',
      detail: `${formatKm(refill.odometer_km)} · ${formatNumber(refill.fuel_amount_liters)} L · ${formatDate(refill.filled_at)}`,
      confirmLabel: 'Delete',
      onConfirm: async () => {
        setConfirmDialog(null)
        if (!session || !supabase) return
        setBusyAction('Deleting fill…')
        setNotice(null)
        const { error } = await supabase.from('refills').delete().eq('id', refill.id)
        if (error) { setNotice({ type: 'error', text: error.message }); setBusyAction(''); return }
        setRefills((current) => current.filter((r) => r.id !== refill.id))
        setNotice({ type: 'success', text: 'Fill deleted' })
        setBusyAction('')
      },
    })
  }

  const handleSaveProfile = async (event) => {
    event.preventDefault()
    if (!session || !supabase) return

    setBusyAction('Saving profile…')
    setNotice(null)

    const updates = []

    updates.push(
      supabase.from('profiles').upsert({
        id: session.user.id,
        display_name: profileForm.displayName.trim() || null,
      })
    )

    if (profileForm.newPassword) {
      updates.push(supabase.auth.updateUser({ password: profileForm.newPassword }))
    }

    const results = await Promise.all(updates)
    const firstError = results.find((r) => r.error)?.error

    if (firstError) {
      setNotice({ type: 'error', text: firstError.message })
      setBusyAction('')
      return
    }

    setProfile((p) => ({ ...p, display_name: profileForm.displayName.trim() || null }))
    setProfileForm((f) => ({ ...f, newPassword: '' }))
    setNotice({ type: 'success', text: 'Profile saved' })
    setShowProfile(false)
    setBusyAction('')
  }

  const selectedCycles = selectedCarStats
    ? selectedCarStats.summaries.filter((summary) => summary.economyLPer100Km !== null)
    : []

  const carModel = (car) => [car.make, car.model].filter(Boolean).join(' ')

  const signEconomy = selectedCarStats?.averageEconomy ?? null

  const oilStatus = selectedCar && oilAvailable
    ? getOilStatus({ car: selectedCar, oilChanges, refills })
    : null

  const openOilLog = () => {
    setActiveTab('oil')
    setOilEditor({ change: null })
  }

  const handleSaveOil = async (payload) => {
    if (!session || !supabase || !selectedCar || !oilEditor) return
    const editing = oilEditor.change

    setBusyAction('Saving oil change…')
    setNotice(null)

    const query = editing
      ? supabase.from('oil_changes').update(payload).eq('id', editing.id)
      : supabase.from('oil_changes').insert({ ...payload, user_id: session.user.id, car_id: selectedCar.id })

    const { data, error } = await query.select('*').single()

    if (error) {
      setNotice({ type: 'error', text: error.message })
      setBusyAction('')
      return
    }

    setOilChanges((current) =>
      editing ? current.map((o) => (o.id === data.id ? data : o)) : [data, ...current],
    )
    setOilEditor(null)
    setNotice({ type: 'success', text: editing ? 'Oil change updated' : 'Oil change logged' })
    setBusyAction('')
  }

  const handleDeleteOil = (change) => {
    setConfirmDialog({
      message: 'Delete this oil change?',
      detail: `${formatKm(change.odometer_km)} · ${formatDate(change.changed_at)}`,
      confirmLabel: 'Delete',
      onConfirm: async () => {
        setConfirmDialog(null)
        if (!session || !supabase) return
        setBusyAction('Deleting oil change…')
        setNotice(null)
        const { error } = await supabase.from('oil_changes').delete().eq('id', change.id)
        if (error) { setNotice({ type: 'error', text: error.message }); setBusyAction(''); return }
        setOilChanges((current) => current.filter((o) => o.id !== change.id))
        setNotice({ type: 'success', text: 'Oil change deleted' })
        setBusyAction('')
      },
    })
  }

  if (loading) {
    return (
      <>
        <AppNav title={appTitle} darkMode={darkMode} onToggleDark={toggleDark} />
        <main className="app-shell">
          <p className="loading-label">Loading garage</p>
        </main>
      </>
    )
  }

  return (
    <>
      <AppNav
        title={appTitle}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        session={session}
        onSignOut={handleSignOut}
        busyAction={busyAction}
        onOpenProfile={() => setShowProfile(true)}
      />
      <main className="app-shell">
      {session && (
        <>
          <section className="road-sign" aria-label="Selected car">
            <div className="road-sign-inner" key={selectedCar?.id ?? 'none'}>
              <div className="sign-main">
                <div className="sign-title">
                  <h1 className="sign-name">{selectedCar ? selectedCar.name : 'No car selected'}</h1>
                  {selectedCar && carModel(selectedCar) && (
                    <span className="sign-model">{carModel(selectedCar)}</span>
                  )}
                </div>
                <div className="sign-reading">
                  <span className="sign-value">{formatNumber(signEconomy, 1)}</span>
                  <span className="sign-unit">L/100km average</span>
                </div>
                {signEconomy !== null ? (
                  <EconomyGauge value={signEconomy} size="lg" showLabel={false} />
                ) : (
                  <p className="sign-hint">
                    {selectedCar
                      ? 'Log two full fills to see consumption'
                      : 'Add a car to start logging fills'}
                  </p>
                )}
              </div>
              {selectedCar && (
                <dl className="sign-list">
                  <div>
                    <dt>Last cycle</dt>
                    <dd>{formatNumber(selectedCarStats?.lastEconomy, 1)}</dd>
                  </div>
                  <div>
                    <dt>Fills</dt>
                    <dd>{selectedCarStats?.summaries.length ?? 0}</dd>
                  </div>
                  <div>
                    <dt>Spent</dt>
                    <dd>{formatCurrency(selectedCarStats?.totalSpent)}</dd>
                  </div>
                </dl>
              )}
            </div>
          </section>

          <OilWarning status={oilStatus} onLog={openOilLog} />

          <dl className="totals" aria-label="All cars">
            <div>
              <dt>Cars</dt>
              <dd>{cars.length}</dd>
            </div>
            <div>
              <dt>Fills</dt>
              <dd>{refills.length}</dd>
            </div>
            <div>
              <dt>Spent</dt>
              <dd>{formatCurrency(totalSpend)}</dd>
            </div>
            <div>
              <dt>Litres</dt>
              <dd>{refills.length > 0 ? `${formatNumber(totalLitres, 1)} L` : '--'}</dd>
            </div>
            <div>
              <dt>Average price</dt>
              <dd>{avgFuelPrice !== null ? `${formatCurrency(avgFuelPrice)}/L` : '--'}</dd>
            </div>
          </dl>
        </>
      )}

      {notice ? (
        <section
          className={notice.type === 'error' ? 'notice error' : 'notice success'}
          aria-live="polite"
        >
          {notice.text}
        </section>
      ) : null}

      {busyAction ? (
        <section className="notice neutral" aria-live="polite">
          {busyAction}
        </section>
      ) : null}

      {!isSupabaseConfigured ? (
        <section className="card setup-card">
          <h2>Connect Supabase first</h2>
          <p>
            Add <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in a local <code>.env</code>{' '}
            file,
            then run the SQL from <code>supabase/schema.sql</code>.
          </p>
          <p className="muted">
            The app UI is ready, but login and saved data need those values before
            the forms can talk to your database.
          </p>
        </section>
      ) : !session ? (
        <section className="card auth-card">
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={authMode === 'signIn'}
              className={authMode === 'signIn' ? 'toggle active' : 'toggle'}
              onClick={() => setAuthMode('signIn')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMode === 'signUp'}
              className={authMode === 'signUp' ? 'toggle active' : 'toggle'}
              onClick={() => setAuthMode('signUp')}
            >
              Register
            </button>
          </div>
          <div className="auth-header">
            <h1>{authMode === 'signIn' ? `Sign in to ${appTitle}` : `Create your ${appTitle} account`}</h1>
            <p>Log every fill and see what each car really uses per 100 km</p>
          </div>

          <form className="stack" onSubmit={handleAuthSubmit}>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={authForm.email}
                onChange={(event) =>
                  setAuthForm((currentValue) => ({
                    ...currentValue,
                    email: event.target.value,
                  }))
                }
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </label>

            <label className="field">
              <span>Password</span>
              <input
                type="password"
                value={authForm.password}
                onChange={(event) =>
                  setAuthForm((currentValue) => ({
                    ...currentValue,
                    password: event.target.value,
                  }))
                }
                placeholder="At least 6 characters"
                autoComplete={authMode === 'signIn' ? 'current-password' : 'new-password'}
                minLength="6"
                required
              />
            </label>

            <button className="primary-button" type="submit" disabled={Boolean(busyAction)}>
              {authMode === 'signIn' ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </section>
      ) : (
        <div className="workspace">
          <section className="garage-panel" aria-labelledby="garage-title">
            <div className="section-head">
              <h2 id="garage-title">Garage</h2>
              <button
                type="button"
                className="secondary-button button-sm"
                onClick={() => setShowAddCar(true)}
              >
                <IconPlus />
                Add car
              </button>
            </div>

            {cars.length === 0 ? (
              <p className="empty-state">
                No cars yet. Add your first car to start logging fills.
              </p>
            ) : (
              <ul className="car-list">
                {cars.map((car) => {
                  const metrics = carMetrics[car.id]

                  return (
                    <li key={car.id}>
                      <div
                        className={selectedCarId === car.id ? 'car-row active' : 'car-row'}
                        onClick={() => setSelectedCarId(car.id)}
                        role="button"
                        tabIndex={0}
                        aria-pressed={selectedCarId === car.id}
                        onKeyDown={(e) => e.key === 'Enter' && setSelectedCarId(car.id)}
                      >
                        <div className="car-row-main">
                          <span className="car-name">{car.name}</span>
                          <span className="car-meta">
                            {carModel(car) || 'No model set'}
                            {car.fuel_type && <span className="car-fuel">{car.fuel_type}</span>}
                          </span>
                        </div>
                        <span className="car-figure">
                          {metrics?.averageEconomy != null ? formatNumber(metrics.averageEconomy, 1) : '--'}
                        </span>
                        <div className="car-row-foot">
                          {car.tank_capacity_liters && metrics?.latestRefill ? (
                            <div className="tank-bar" title="Last fill compared with tank capacity">
                              <div
                                className="tank-fill"
                                style={{
                                  width: `${Math.min(100, (Number(metrics.latestRefill.fuel_amount_liters) / car.tank_capacity_liters) * 100)}%`,
                                }}
                              />
                            </div>
                          ) : null}
                          <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="card-action-btn"
                              title="Edit car"
                              aria-label={`Edit ${car.name}`}
                              onClick={() => {
                                setCarForm({
                                  name: car.name,
                                  make: car.make ?? '',
                                  model: car.model ?? '',
                                  tankCapacity: car.tank_capacity_liters ?? '',
                                  fuelType: car.fuel_type ?? '',
                                  oilIntervalKm: String(car.oil_interval_km ?? DEFAULT_OIL_INTERVAL_KM),
                                  oilIntervalMonths: String(car.oil_interval_months ?? DEFAULT_OIL_INTERVAL_MONTHS),
                                })
                                setEditCar(car)
                              }}
                            ><IconEdit /></button>
                            <button
                              type="button"
                              className="card-action-btn card-action-btn--danger"
                              title="Delete car"
                              aria-label={`Delete ${car.name}`}
                              onClick={() => handleDeleteCar(car)}
                            ><IconDelete /></button>
                          </div>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            <SiriPanel userId={session?.user?.id} />
          </section>

          <div className="detail-panel">
            {selectedCar ? (
              <>
                <div className="view-tabs" role="tablist" aria-label="Car records">
                  {[
                    ['fuel', 'Fuel'],
                    ['oil', 'Oil'],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === id}
                      className={activeTab === id ? 'view-tab active' : 'view-tab'}
                      onClick={() => setActiveTab(id)}
                    >
                      {label}
                      {id === 'oil' && (oilStatus?.state === 'soon' || oilStatus?.state === 'overdue') && (
                        <span className={`tab-flag tab-flag--${oilStatus.state}`} aria-label="Oil change due" />
                      )}
                    </button>
                  ))}
                </div>

                {activeTab === 'oil' ? (
                  oilAvailable ? (
                    <OilTab
                      status={oilStatus}
                      onLog={() => setOilEditor({ change: null })}
                      onEdit={(change) => setOilEditor({ change })}
                      onDelete={handleDeleteOil}
                    />
                  ) : (
                    <p className="empty-state">
                      Oil tracking needs a one-time database update. Run supabase/migrations/001_oil_changes.sql in the Supabase SQL editor, then reload.
                    </p>
                  )
                ) : (
                  <>
                    <section className="detail-section" aria-labelledby="trend-title">
                      <div className="section-head">
                        <h2 id="trend-title">Consumption per cycle</h2>
                        {selectedCycles.length >= 2 && selectedCarStats?.averageEconomy != null && (
                          <span className="chart-key">
                            <span className="chart-key-line" aria-hidden="true" />
                            Average {formatNumber(selectedCarStats.averageEconomy, 1)} L/100km
                          </span>
                        )}
                      </div>
                      <ConsumptionChart
                        cycles={selectedCycles}
                        average={selectedCarStats?.averageEconomy ?? null}
                      />
                    </section>

                    <section className="detail-section" aria-labelledby="history-title">
                      <div className="section-head">
                        <h2 id="history-title">Fill history</h2>
                        <button
                          type="button"
                          className="primary-button button-sm"
                          onClick={() => setShowAddRefill(true)}
                        >
                          <IconPlus />
                          Log fill
                        </button>
                      </div>

                      {selectedCarHistory.length === 0 ? (
                        <p className="empty-state">No fills logged for this car yet. Log a fill after your next visit to the pump.</p>
                      ) : (
                        <div className="history">
                          <div className="history-head" aria-hidden="true">
                            <span>Date</span>
                            <span className="num">Odometer</span>
                            <span className="num">Litres</span>
                            <span className="num">Price/L</span>
                            <span className="num">Total</span>
                            <span>Consumption</span>
                            <span />
                          </div>
                          <ul className="history-list">
                            {selectedCarHistory.map((refill) => (
                              <li key={refill.id} className="fill-row">
                                <div className="fill-date">
                                  {formatDate(refill.filled_at)}
                                  {refill.fuel_grade && <span className="fill-note">{refill.fuel_grade}</span>}
                                </div>
                                <div className="fill-cell fill-cell--odo" data-label="Odometer">
                                  {formatKm(refill.odometer_km)}
                                </div>
                                <div className="fill-cell fill-cell--litres" data-label="Litres">
                                  {formatNumber(refill.fuel_amount_liters)} L
                                </div>
                                <div className="fill-cell fill-cell--price" data-label="Price/L">
                                  {formatCurrency(refill.fuel_price)}
                                </div>
                                <div className="fill-cell fill-cell--total" data-label="Total">
                                  {formatCurrency(refill.totalCost)}
                                </div>
                                <div className="fill-economy" data-label="Consumption">
                                  {refill.economyLPer100Km !== null ? (
                                    <>
                                      <EconomyGauge value={refill.economyLPer100Km} size="sm" showLabel={true} />
                                      <span className="fill-note">over {formatKm(refill.distanceKm)}</span>
                                    </>
                                  ) : (
                                    <span className="fill-note">
                                      {refill.fill_to_top ? 'Pending next full fill' : 'Partial fill'}
                                    </span>
                                  )}
                                </div>
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="card-action-btn"
                                    title="Edit fill"
                                    aria-label="Edit fill"
                                    onClick={() => {
                                      const d = new Date(refill.filled_at)
                                      const local = new Date(d - d.getTimezoneOffset() * 60000)
                                        .toISOString().slice(0, 16)
                                      setRefillForm({
                                        carId: refill.car_id,
                                        odometer: refill.odometer_km,
                                        fuelPrice: refill.fuel_price,
                                        fuelAmount: refill.fuel_amount_liters,
                                        fillToTop: refill.fill_to_top,
                                        fuelGrade: refill.fuel_grade ?? '',
                                        filledAt: local,
                                      })
                                      setEditRefill(refill)
                                    }}
                                  ><IconEdit /></button>
                                  <button
                                    type="button"
                                    className="card-action-btn card-action-btn--danger"
                                    title="Delete fill"
                                    aria-label="Delete fill"
                                    onClick={() => handleDeleteRefill(refill)}
                                  ><IconDelete /></button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  </>
                )}
              </>
            ) : (
              <div className="empty-block">
                <p className="empty-state">
                  {cars.length === 0 ? 'Your fill history will show here once you add a car.' : 'Select a car to see its fill history.'}
                </p>
                {cars.length > 0 && (
                  <button
                    type="button"
                    className="primary-button button-sm"
                    onClick={() => setShowAddRefill(true)}
                  >
                    <IconPlus />
                    Log fill
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </main>

    {showAddCar && (
      <Modal title="Add car" onClose={() => setShowAddCar(false)}>
        <form className="stack" onSubmit={handleAddCar}>
          <label className="field">
            <span>Car name</span>
            <input
              type="text"
              value={carForm.name}
              onChange={(event) =>
                setCarForm((currentValue) => ({ ...currentValue, name: event.target.value }))
              }
              placeholder="Family hatchback"
              required
              autoFocus
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span>Make</span>
              <input
                type="text"
                value={carForm.make}
                onChange={(event) =>
                  setCarForm((currentValue) => ({ ...currentValue, make: event.target.value }))
                }
                placeholder="Volkswagen"
              />
            </label>
            <label className="field">
              <span>Model</span>
              <input
                type="text"
                value={carForm.model}
                onChange={(event) =>
                  setCarForm((currentValue) => ({ ...currentValue, model: event.target.value }))
                }
                placeholder="Golf"
              />
            </label>
          </div>

          <div className="field-row">
            <label className="field">
              <span>Tank capacity (L)</span>
              <input
                type="number"
                min="0"
                step="0.1"
                value={carForm.tankCapacity}
                onChange={(event) =>
                  setCarForm((currentValue) => ({
                    ...currentValue,
                    tankCapacity: event.target.value,
                  }))
                }
                placeholder="55"
              />
            </label>
            <label className="field">
              <span>Fuel type</span>
              <select
                value={carForm.fuelType}
                onChange={(event) =>
                  setCarForm((currentValue) => ({ ...currentValue, fuelType: event.target.value }))
                }
              >
                <option value="">Select…</option>
                {FUEL_TYPES.map((ft) => (
                  <option key={ft} value={ft}>{ft}</option>
                ))}
              </select>
            </label>
          </div>
          {oilAvailable && (
            <div className="field-row">
              <label className="field">
                <span>Oil change every (km)</span>
                <input type="number" min="1" step="500" value={carForm.oilIntervalKm} required
                  onChange={(e) => setCarForm((f) => ({ ...f, oilIntervalKm: e.target.value }))} />
              </label>
              <label className="field">
                <span>or every (months)</span>
                <input type="number" min="1" step="1" value={carForm.oilIntervalMonths} required
                  onChange={(e) => setCarForm((f) => ({ ...f, oilIntervalMonths: e.target.value }))} />
              </label>
            </div>
          )}

          <button className="primary-button" type="submit" disabled={Boolean(busyAction)}>
            Add car
          </button>
        </form>
      </Modal>
    )}

    {showAddRefill && (
      <Modal title="Log fill" onClose={closeAddRefill}>
        <form className="stack" onSubmit={handleAddRefill}>
          <ReceiptScanner result={receiptScan?.parsed ?? null} onResult={applyReceipt} />

          <label className="field">
            <span>Car</span>
            <select
              value={refillForm.carId || selectedCarId || ''}
              onChange={(event) =>
                setRefillForm((currentValue) => ({ ...currentValue, carId: event.target.value }))
              }
              required
            >
              <option value="" disabled>Select a car</option>
              {cars.map((car) => (
                <option key={car.id} value={car.id}>{car.name}</option>
              ))}
            </select>
          </label>

          <div className="field-row">
            <label className="field">
              <span>Odometer (km)</span>
              <input
                type="number"
                min="0"
                step="0.1"
                value={refillForm.odometer}
                onChange={(event) =>
                  setRefillForm((currentValue) => ({
                    ...currentValue,
                    odometer: event.target.value,
                  }))
                }
                placeholder="120540"
                required
                autoFocus
              />
            </label>
            <label className="field">
              <span>Fuel price (per L) {fromReceipt('price')}</span>
              <input
                type="number"
                min="0"
                step="0.001"
                value={refillForm.fuelPrice}
                onChange={(event) =>
                  setRefillForm((currentValue) => ({
                    ...currentValue,
                    fuelPrice: event.target.value,
                  }))
                }
                placeholder="2.59"
                required
              />
            </label>
          </div>

          <div className="field-row">
            <label className="field">
              <span>Fuel amount (L) {fromReceipt('litres')}</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={refillForm.fuelAmount}
                onChange={(event) =>
                  setRefillForm((currentValue) => ({
                    ...currentValue,
                    fuelAmount: event.target.value,
                  }))
                }
                placeholder="42.50"
                required
              />
            </label>
            <label className="field">
              <span>Filled at {fromReceipt('filledAt')}</span>
              <input
                type="datetime-local"
                value={refillForm.filledAt}
                onChange={(event) =>
                  setRefillForm((currentValue) => ({
                    ...currentValue,
                    filledAt: event.target.value,
                  }))
                }
                required
              />
            </label>
          </div>

          <label className="field">
            <span>Fuel <span className="field-hint">(optional)</span> {fromReceipt('fuelGrade')}</span>
            <input
              type="text"
              value={refillForm.fuelGrade}
              onChange={(event) =>
                setRefillForm((currentValue) => ({ ...currentValue, fuelGrade: event.target.value }))
              }
              placeholder="Diesel, A95, LPG"
              maxLength={40}
            />
          </label>

          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={refillForm.fillToTop}
              onChange={(event) =>
                setRefillForm((currentValue) => ({
                  ...currentValue,
                  fillToTop: event.target.checked,
                }))
              }
            />
            <span>Filled to top (full fill)</span>
          </label>

          <button
            className="primary-button"
            type="submit"
            disabled={Boolean(busyAction)}
          >
            Log fill
          </button>
        </form>
      </Modal>
    )}

    {editCar && (
      <Modal title={`Edit ${editCar.name}`} onClose={() => { setEditCar(null); setCarForm(carInitialState) }}>
        <form className="stack" onSubmit={handleUpdateCar}>
          <label className="field">
            <span>Car name</span>
            <input type="text" value={carForm.name}
              onChange={(e) => setCarForm((f) => ({ ...f, name: e.target.value }))}
              required autoFocus />
          </label>
          <div className="field-row">
            <label className="field">
              <span>Make</span>
              <input type="text" value={carForm.make} placeholder="Volkswagen"
                onChange={(e) => setCarForm((f) => ({ ...f, make: e.target.value }))} />
            </label>
            <label className="field">
              <span>Model</span>
              <input type="text" value={carForm.model} placeholder="Golf"
                onChange={(e) => setCarForm((f) => ({ ...f, model: e.target.value }))} />
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span>Tank capacity (L)</span>
              <input type="number" min="0" step="0.1" value={carForm.tankCapacity} placeholder="55"
                onChange={(e) => setCarForm((f) => ({ ...f, tankCapacity: e.target.value }))} />
            </label>
            <label className="field">
              <span>Fuel type</span>
              <select value={carForm.fuelType}
                onChange={(e) => setCarForm((f) => ({ ...f, fuelType: e.target.value }))}>
                <option value="">Select…</option>
                {FUEL_TYPES.map((ft) => <option key={ft} value={ft}>{ft}</option>)}
              </select>
            </label>
          </div>
          {oilAvailable && (
            <div className="field-row">
              <label className="field">
                <span>Oil change every (km)</span>
                <input type="number" min="1" step="500" value={carForm.oilIntervalKm} required
                  onChange={(e) => setCarForm((f) => ({ ...f, oilIntervalKm: e.target.value }))} />
              </label>
              <label className="field">
                <span>or every (months)</span>
                <input type="number" min="1" step="1" value={carForm.oilIntervalMonths} required
                  onChange={(e) => setCarForm((f) => ({ ...f, oilIntervalMonths: e.target.value }))} />
              </label>
            </div>
          )}
          <button className="primary-button" type="submit" disabled={Boolean(busyAction)}>
            Save changes
          </button>
        </form>
      </Modal>
    )}

    {editRefill && (
      <Modal title="Edit fill" onClose={() => { setEditRefill(null); setRefillForm({ ...refillInitialState, filledAt: getDefaultDateTime() }) }}>
        <form className="stack" onSubmit={handleUpdateRefill}>
          <div className="field-row">
            <label className="field">
              <span>Odometer (km)</span>
              <input type="number" min="0" step="0.1" value={refillForm.odometer} required autoFocus
                onChange={(e) => setRefillForm((f) => ({ ...f, odometer: e.target.value }))} />
            </label>
            <label className="field">
              <span>Fuel price (per L)</span>
              <input type="number" min="0" step="0.001" value={refillForm.fuelPrice} required
                onChange={(e) => setRefillForm((f) => ({ ...f, fuelPrice: e.target.value }))} />
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span>Fuel amount (L)</span>
              <input type="number" min="0" step="0.01" value={refillForm.fuelAmount} required
                onChange={(e) => setRefillForm((f) => ({ ...f, fuelAmount: e.target.value }))} />
            </label>
            <label className="field">
              <span>Date & time</span>
              <input type="datetime-local" value={refillForm.filledAt} required
                onChange={(e) => setRefillForm((f) => ({ ...f, filledAt: e.target.value }))} />
            </label>
          </div>
          <label className="field">
            <span>Fuel <span className="field-hint">(optional)</span></span>
            <input type="text" value={refillForm.fuelGrade} placeholder="Diesel, A95, LPG" maxLength={40}
              onChange={(e) => setRefillForm((f) => ({ ...f, fuelGrade: e.target.value }))} />
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={refillForm.fillToTop}
              onChange={(e) => setRefillForm((f) => ({ ...f, fillToTop: e.target.checked }))} />
            <span>Filled to top (full fill)</span>
          </label>
          <button className="primary-button" type="submit" disabled={Boolean(busyAction)}>
            Save changes
          </button>
        </form>
      </Modal>
    )}

    {showProfile && (
      <Modal title="Profile" onClose={() => setShowProfile(false)}>
        <form className="stack" onSubmit={handleSaveProfile}>
          <label className="field">
            <span>Email</span>
            <input type="email" value={session?.user?.email ?? ''} disabled />
          </label>
          <label className="field">
            <span>Display name</span>
            <input type="text" value={profileForm.displayName} placeholder="Your name"
              onChange={(e) => setProfileForm((f) => ({ ...f, displayName: e.target.value }))} />
          </label>
          <label className="field">
            <span>New password <span className="field-hint">(leave blank to keep current)</span></span>
            <input type="password" value={profileForm.newPassword} placeholder="At least 6 characters"
              minLength={profileForm.newPassword ? 6 : undefined}
              onChange={(e) => setProfileForm((f) => ({ ...f, newPassword: e.target.value }))} />
          </label>
          <button className="primary-button" type="submit" disabled={Boolean(busyAction)}>
            Save profile
          </button>
        </form>
      </Modal>
    )}

    {oilEditor && selectedCar && (
      <OilChangeModal
        key={oilEditor.change?.id ?? 'new'}
        change={oilEditor.change}
        defaultOdometer={oilStatus?.currentOdometer ?? ''}
        busy={Boolean(busyAction)}
        onClose={() => setOilEditor(null)}
        onSave={handleSaveOil}
      />
    )}

    {confirmDialog && (
      <ConfirmDialog
        message={confirmDialog.message}
        detail={confirmDialog.detail}
        confirmLabel={confirmDialog.confirmLabel}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog(null)}
      />
    )}
    </>
  )
}

export default App
