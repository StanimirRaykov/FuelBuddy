import { useRef, useState } from 'react'
import { formatCurrency, formatNumber } from '../../lib/format'
import { supabase } from '../../lib/supabase'
import { loadPatterns } from './learnPatterns'
import { parseReceipt } from './parseReceipt'
import { recognizeReceipt } from './scanReceipt'

function IconReceipt() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 3h14v18l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </svg>
  )
}

const STATION_NAMES = {
  shell: 'Shell', omv: 'OMV', lukoil: 'Lukoil', eko: 'EKO', petrol: 'Petrol',
  rompetrol: 'Rompetrol', gazprom: 'Gazprom', avia: 'AVIA', bulmarket: 'Bulmarket',
}

/**
 * "Scan receipt" button for the Log fill form. Reads the photo on the device,
 * applies anything learned from this station before, and hands the result to
 * onResult(parsed, knownPatterns). Nothing is saved here.
 */
export function ReceiptScanner({ result, onResult }) {
  const inputRef = useRef(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setError('')
    setProgress(0)

    try {
      const text = await recognizeReceipt(file, setProgress)
      const firstPass = parseReceipt(text)
      const known = supabase ? await loadPatterns(supabase, firstPass.station) : []
      const parsed = known.length > 0 ? parseReceipt(text, known) : firstPass

      if (parsed.litres === null && parsed.price === null && parsed.total === null) {
        setError('No fuel amounts found on that receipt. For a photo, try again with the receipt flat and in good light.')
      } else {
        onResult(parsed, known)
      }
    } catch (scanError) {
      setError(scanError.message || 'The receipt could not be read')
    } finally {
      setProgress(null)
    }
  }

  const scanning = progress !== null
  const stationName = result ? STATION_NAMES[result.station] ?? null : null

  return (
    <div className="receipt-scan">
      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf"
        className="visually-hidden"
        onChange={handleFile}
        tabIndex={-1}
        aria-hidden="true"
      />
      <button
        type="button"
        className="secondary-button receipt-scan-button"
        onClick={() => inputRef.current?.click()}
        disabled={scanning}
      >
        <IconReceipt />
        {scanning
          ? `Reading receipt ${Math.round(progress * 100)}%`
          : result ? 'Scan another receipt' : 'Scan receipt'}
      </button>

      {!result && !scanning && !error && (
        <p className="receipt-scan-hint">
          Photo or PDF, read on this device. Fills in litres, price, fuel and date for you to check.
        </p>
      )}

      {error && <p className="receipt-scan-error" role="alert">{error}</p>}

      {result && !scanning && (
        <p className={`receipt-scan-summary${result.consistent ? '' : ' receipt-scan-summary--check'}`}>
          {stationName ? `${stationName} receipt: ` : 'Receipt: '}
          {result.fuelGrade ? `${result.fuelGrade}, ` : ''}
          {formatNumber(result.litres)} L at {formatCurrency(result.price)} = {formatCurrency(result.total)}
          {result.consistent
            ? ''
            : '. The amounts don’t add up, so check them before saving.'}
        </p>
      )}
    </div>
  )
}
