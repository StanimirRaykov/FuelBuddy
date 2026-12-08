const currency = import.meta.env.VITE_CURRENCY || 'EUR'

export const getDefaultDateTime = () => {
  const localNow = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
  return localNow.toISOString().slice(0, 16)
}

export const formatNumber = (value, fractionDigits = 2) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '--'
  }

  return Number(value).toFixed(fractionDigits)
}

export const formatCurrency = (value) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '--'
  }

  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))
}

export const formatKm = (value) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '--'
  }

  return `${new Intl.NumberFormat('en-IE', { maximumFractionDigits: 0 }).format(Number(value))} km`
}

export const formatShortDate = (value) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(value))

export const formatDate = (value) => {
  if (!value) {
    return '--'
  }

  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}
