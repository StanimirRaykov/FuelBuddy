// log-fill: saves a fill sent from a Siri Shortcut and answers with one
// sentence for Siri to read out.
//
// POST /functions/v1/log-fill
// Header: x-fuelbuddy-key: <personal key created in the app>
// Body (JSON): { litres, price, odometer, full?: boolean, car?: string }
// Numbers may use a comma ("48,05"), as Siri does in some languages.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
)

const reply = (text: string, status = 200) =>
  new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const cleaned = value.trim().replace(/\s/g, '').replace(',', '.')
  if (cleaned === '') return null
  const number = Number(cleaned)
  return Number.isFinite(number) ? number : null
}

const toBoolean = (value: unknown): boolean => {
  if (value === undefined || value === null || value === '') return true
  if (typeof value === 'boolean') return value
  return !/^(false|no|0|не)$/i.test(String(value).trim())
}

const sha256 = async (text: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const say = (value: number, digits: number) =>
  value.toFixed(digits).replace(/\.?0+$/, '')

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply('Send a POST request.', 405)

  const key = req.headers.get('x-fuelbuddy-key')?.trim()
  if (!key) return reply('The FuelBuddy key is missing from the shortcut.', 401)

  const { data: apiKey } = await supabase
    .from('api_keys')
    .select('id, user_id')
    .eq('key_hash', await sha256(key))
    .maybeSingle()
  if (!apiKey) return reply('That FuelBuddy key is not valid. Create a new one in the app.', 401)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return reply('The shortcut sent something that is not JSON.', 400)
  }

  const litres = toNumber(body.litres)
  const price = toNumber(body.price)
  const odometer = toNumber(body.odometer)
  const full = toBoolean(body.full)

  if (litres === null || litres <= 0 || litres > 500) return reply('I need the litres as a number.', 400)
  if (price === null || price <= 0 || price > 20) return reply('I need the price per litre as a number.', 400)
  if (odometer === null || odometer < 0) return reply('I need the odometer in kilometres.', 400)

  const { data: cars } = await supabase
    .from('cars')
    .select('id, name')
    .eq('user_id', apiKey.user_id)
    .order('created_at')
  if (!cars || cars.length === 0) return reply('Add a car in FuelBuddy first.', 400)

  // Pick the car: by name if given, else the only car, else the one filled most recently.
  let car = cars[0]
  const wanted = typeof body.car === 'string' ? body.car.trim().toLowerCase() : ''
  if (wanted) {
    const match = cars.find((c) => c.name.toLowerCase() === wanted) ??
      cars.find((c) => c.name.toLowerCase().includes(wanted))
    if (!match) return reply(`I can't find a car called ${body.car}.`, 400)
    car = match
  } else if (cars.length > 1) {
    const { data: last } = await supabase
      .from('refills')
      .select('car_id')
      .eq('user_id', apiKey.user_id)
      .order('filled_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    car = cars.find((c) => c.id === last?.car_id) ?? cars[0]
  }

  const { data: history } = await supabase
    .from('refills')
    .select('odometer_km, fuel_amount_liters, fill_to_top')
    .eq('car_id', car.id)
    .order('odometer_km', { ascending: false })

  const latest = history?.[0] ? Number(history[0].odometer_km) : 0
  if (latest > 0 && odometer <= latest) {
    return reply(`The odometer must be more than ${Math.round(latest)} kilometres for ${car.name}. Nothing was saved.`, 400)
  }

  const { error } = await supabase.from('refills').insert({
    user_id: apiKey.user_id,
    car_id: car.id,
    odometer_km: odometer,
    fuel_price: price,
    fuel_amount_liters: litres,
    fill_to_top: full,
    filled_at: new Date().toISOString(),
  })
  if (error) return reply('FuelBuddy could not save the fill. Try again in the app.', 500)

  await supabase.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', apiKey.id)

  let sentence = `Saved ${say(litres, 2)} litres at ${say(price, 3)} for ${car.name}. Total ${(litres * price).toFixed(2)}.`

  // Full-to-full consumption for the cycle this fill closes.
  if (full && history) {
    let cycleLitres = litres
    for (const fill of history) {
      if (fill.fill_to_top) {
        const distance = odometer - Number(fill.odometer_km)
        if (distance > 0) {
          sentence += ` That's ${(cycleLitres / distance * 100).toFixed(1)} litres per 100 kilometres since the last full tank.`
        }
        break
      }
      cycleLitres += Number(fill.fuel_amount_liters)
    }
  }

  return reply(sentence)
})
