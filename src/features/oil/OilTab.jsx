import { useState } from 'react'
import { IconDelete, IconEdit, IconPlus, Modal } from '../../components/ui'
import { formatCurrency, formatKm, formatNumber } from '../../lib/format'
import { describeOilStatus, formatDay } from './oilStatus'

const toDateInput = (value) => {
  const date = value ? new Date(value) : new Date()
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

// Stored at local noon so the calendar day never shifts across time zones.
const fromDateInput = (value) => new Date(`${value}T12:00:00`).toISOString()

function IconWarning() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5 21.5 12 12 21.5 2.5 12z" />
      <path d="M12 8v5M12 16.5h.01" />
    </svg>
  )
}

/** Yellow warning-sign panel shown under the guide sign when oil is due. */
export function OilWarning({ status, onLog }) {
  if (!status || (status.state !== 'soon' && status.state !== 'overdue')) {
    return null
  }

  return (
    <section
      className={`oil-warning oil-warning--${status.state}`}
      role="status"
      aria-live="polite"
    >
      <span className="oil-warning-icon"><IconWarning /></span>
      <p className="oil-warning-text">{describeOilStatus(status)}</p>
      <button type="button" className="oil-warning-action" onClick={onLog}>
        Log oil change
      </button>
    </section>
  )
}

export function OilTab({ status, onLog, onEdit, onDelete }) {
  const history = status?.history ?? []

  return (
    <section className="detail-section" aria-labelledby="oil-title">
      <div className="section-head">
        <h2 id="oil-title">Oil changes</h2>
        <button type="button" className="primary-button button-sm" onClick={onLog}>
          <IconPlus />
          Log oil change
        </button>
      </div>

      <div className={`oil-status oil-status--${status?.state ?? 'none'}`}>
        <p className="oil-status-line">{describeOilStatus(status)}</p>
        {status && (
          <p className="oil-status-sub">
            Interval {formatKm(status.intervalKm)} or {status.intervalMonths} months, whichever comes first.
            {' '}Change it in the car settings.
          </p>
        )}
      </div>

      {history.length === 0 ? (
        <p className="empty-state">
          Log your last oil change and FuelBuddy will track when the next one is due.
        </p>
      ) : (
        <div className="history oil-history">
          <div className="history-head" aria-hidden="true">
            <span>Date</span>
            <span className="num">Odometer</span>
            <span>Oil</span>
            <span className="num">Cost</span>
            <span>Notes</span>
            <span />
          </div>
          <ul className="history-list">
            {history.map((change) => (
              <li key={change.id} className="fill-row">
                <div className="fill-date">{formatDay(change.changed_at)}</div>
                <div className="fill-cell fill-cell--odo" data-label="Odometer">
                  {formatKm(change.odometer_km)}
                </div>
                <div className="oil-cell oil-cell--spec" data-label="Oil">
                  {change.oil_spec || 'Not set'}
                  {change.oil_amount_liters ? ` ${formatNumber(change.oil_amount_liters, 1)} L` : ''}
                  <span className="fill-note">{change.filter_changed ? 'Filter changed' : 'Filter kept'}</span>
                </div>
                <div className="fill-cell fill-cell--total" data-label="Cost">
                  {change.cost !== null && change.cost !== undefined ? formatCurrency(change.cost) : '--'}
                </div>
                <div className="oil-cell oil-cell--notes" data-label="Notes">
                  {change.notes || <span className="fill-note">None</span>}
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="card-action-btn"
                    title="Edit oil change"
                    aria-label="Edit oil change"
                    onClick={() => onEdit(change)}
                  ><IconEdit /></button>
                  <button
                    type="button"
                    className="card-action-btn card-action-btn--danger"
                    title="Delete oil change"
                    aria-label="Delete oil change"
                    onClick={() => onDelete(change)}
                  ><IconDelete /></button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** Add or edit an oil change. Calls onSave with a payload ready for Supabase. */
export function OilChangeModal({ change, defaultOdometer, busy, onClose, onSave }) {
  const [form, setForm] = useState(() => ({
    odometer: change?.odometer_km ?? defaultOdometer ?? '',
    changedAt: toDateInput(change?.changed_at),
    oilSpec: change?.oil_spec ?? '',
    oilAmount: change?.oil_amount_liters ?? '',
    filterChanged: change?.filter_changed ?? true,
    cost: change?.cost ?? '',
    notes: change?.notes ?? '',
  }))

  const update = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value
    setForm((current) => ({ ...current, [key]: value }))
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    onSave({
      odometer_km: Number(form.odometer),
      changed_at: fromDateInput(form.changedAt),
      oil_spec: form.oilSpec.trim() || null,
      oil_amount_liters: form.oilAmount === '' ? null : Number(form.oilAmount),
      filter_changed: form.filterChanged,
      cost: form.cost === '' ? null : Number(form.cost),
      notes: form.notes.trim() || null,
    })
  }

  return (
    <Modal title={change ? 'Edit oil change' : 'Log oil change'} onClose={onClose}>
      <form className="stack" onSubmit={handleSubmit}>
        <div className="field-row">
          <label className="field">
            <span>Odometer (km)</span>
            <input type="number" min="0" step="0.1" value={form.odometer} required autoFocus
              onChange={update('odometer')} />
          </label>
          <label className="field">
            <span>Date</span>
            <input type="date" value={form.changedAt} required onChange={update('changedAt')} />
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            <span>Oil</span>
            <input type="text" value={form.oilSpec} placeholder="5W-30" onChange={update('oilSpec')} />
          </label>
          <label className="field">
            <span>Amount (L)</span>
            <input type="number" min="0" step="0.1" value={form.oilAmount} placeholder="4.5"
              onChange={update('oilAmount')} />
          </label>
        </div>
        <label className="field">
          <span>Cost <span className="field-hint">(optional)</span></span>
          <input type="number" min="0" step="0.01" value={form.cost} placeholder="85.00"
            onChange={update('cost')} />
        </label>
        <label className="checkbox-field">
          <input type="checkbox" checked={form.filterChanged} onChange={update('filterChanged')} />
          <span>Oil filter changed too</span>
        </label>
        <label className="field">
          <span>Notes <span className="field-hint">(optional)</span></span>
          <textarea rows="2" value={form.notes} placeholder="Garage, brand, anything to remember"
            onChange={update('notes')} />
        </label>
        <button className="primary-button" type="submit" disabled={busy}>
          {change ? 'Save changes' : 'Log oil change'}
        </button>
      </form>
    </Modal>
  )
}
