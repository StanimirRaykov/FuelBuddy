// Stores and loads the per-station line patterns learned from the user's
// corrections (table public.receipt_patterns, migration 002).

export async function loadPatterns(supabase, station) {
  const { data, error } = await supabase
    .from('receipt_patterns')
    .select('field, label, hits')
    .eq('station_key', station)

  // Missing table (migration not run) or offline: scanning still works, just without learning.
  return error ? [] : data
}

/**
 * Saves what the user confirmed. Each lesson that was already known gets its
 * hit count bumped, so patterns confirmed many times win over one-off ones.
 */
export async function savePatterns(supabase, { userId, station, lessons, known }) {
  if (!lessons.length) return

  const rows = lessons.map((lesson) => {
    const existing = known.find((k) => k.field === lesson.field && k.label === lesson.label)
    return {
      user_id: userId,
      station_key: station,
      field: lesson.field,
      label: lesson.label,
      hits: (existing?.hits ?? 0) + 1,
      updated_at: new Date().toISOString(),
    }
  })

  await supabase
    .from('receipt_patterns')
    .upsert(rows, { onConflict: 'user_id,station_key,field,label' })
}
