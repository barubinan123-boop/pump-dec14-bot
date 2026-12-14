// Pump.fun 6H paper sprint bot (agent-fun/replay/v2), deterministic, no deps.
// Yang saya tiru dari juara msgoone: judul spec-sheet berangka, diversifikasi
// banyak mint, exit disiplin (band pertumbuhan, pacing slot, shock exit).
// Strategy: 20-80% growth band, 10000-slot pacing, 50% shock exit,
// organic-flow filters (dev buy <= 2.5 SOL, largest buy <= 2.5 SOL,
// trailing 3000-slot sell share <= 25%), 0.10 SOL stake cap.
// The harness sends one hello line, then one batch per slot; each batch gets
// exactly one reply line carrying that batch's orders (possibly none).
import { createInterface } from 'node:readline'

// ---- strategy parameters (all concrete, tuned on the dev window) ----
const P = {
  growthLo: 0.2, // enter only after price is +20% over the creation price
  growthHi: 0.8, // ... and before +80% (the champion's 20-80% band)
  reserveLoSol: 3.0, // real quote reserve window, SOL
  reserveHiSol: 15.0,
  minBuyers: 8, // distinct buyers seen before entry
  minTrades: 3,
  flowWindowSlots: 3000, // trailing flow window for the sell-share test
  maxSellShare: 0.25, // sells may be at most 25% of trailing flow
  maxAgeSlots: 10000, // pacing: only coins younger than 10000 slots
  stakeSol: 0.1, // per-coin stake cap (also capped at 1% of real reserve)
  devBuyMaxSol: 2.5, // creator's own buys: organic coins only
  devSellMaxSol: 0.5, // creator already dumping: skip
  maxBuyMaxSol: 2.5, // largest single buy seen: no whale-manufactured pumps
  takeProfit: 0.6,
  stopLoss: 0.12,
  maxHoldSlots: 4000,
  trailArm: 0.15, // trailing exit arms after +15%
  trailDrop: 0.25, // ... and fires on a 25% drop from the peak
  shockExit: 0.5, // trailing-window sells > 50% of reserve: exit
  minHoldSlots: 50,
  slippageBps: 3000,
}
const LAMPORTS = 1_000_000_000
const CREATION_PRICE = 30e9 / 1.073e15 // virtual quote / virtual token at create

type Curve = {
  vq: number; vt: number; rq: number; created: number | null
  trades: number; buyers: Set<string>; complete: boolean
  creator: string | null; devSell: number; devBuy: number; maxBuy: number
  flow: Array<[number, number, boolean]>; fb: number; fs: number
}
type Position = { tokens: number; entrySlot: number; entryPrice: number; peak: number }
type Order = Record<string, unknown>

const curves = new Map<string, Curve>()
const positions = new Map<string, Position>()
const pendingBuys = new Set<string>()
const pendingSells = new Set<string>()
let cash = 10 * LAMPORTS
let maxOpen = 5
let maxOrders = 16
let txFee = 105_000
let orderSeq = 0

function newCurve(created: number | null, creator: string | null): Curve {
  return {
    vq: 0, vt: 1, rq: 0, created, trades: 0, buyers: new Set(),
    complete: false, creator, devSell: 0, devBuy: 0, maxBuy: 0, flow: [], fb: 0, fs: 0,
  }
}
const price = (c: Curve) => c.vq / c.vt

function applyEvent(e: any, slot: number): void {
  const mint = e.mint as string
  if (e.event === 'CreateEvent') {
    const c = newCurve(slot, e.creator ?? null)
    c.vq = Number(e.virtual_quote_reserves)
    c.vt = Number(e.virtual_token_reserves)
    c.rq = 0
    curves.set(mint, c)
  } else if (e.event === 'TradeEvent') {
    let c = curves.get(mint)
    if (!c) { c = newCurve(null, null); curves.set(mint, c) }
    c.vq = Number(e.virtual_quote_reserves)
    c.vt = Number(e.virtual_token_reserves)
    c.rq = Number(e.real_quote_reserves)
    c.trades += 1
    const amt = Number(e.sol_amount)
    if (e.is_buy) {
      c.buyers.add(e.user); c.fb += amt
      if (amt > c.maxBuy) c.maxBuy = amt
      if (e.user === c.creator) c.devBuy += amt
    }
    else {
      c.fs += amt
      if (e.user === c.creator) c.devSell += amt
    }
    c.flow.push([slot, amt, !!e.is_buy])
    while (c.flow.length && c.flow[0][0] < slot - P.flowWindowSlots) {
      const [, a, b] = c.flow.shift()!
      if (b) c.fb -= a; else c.fs -= a
    }
  } else if (e.event === 'CompleteEvent') {
    const c = curves.get(mint)
    if (c) c.complete = true
  }
}

function onBatch(batch: any): Order[] {
  const slot = batch.slot as number
  for (const f of batch.fills ?? []) {
    if (f.side === 'buy') pendingBuys.delete(f.mint)
    else pendingSells.delete(f.mint)
  }
  cash = Number(batch.account?.cash_lamports ?? cash)
  const held = new Map<string, number>()
  for (const p of batch.account?.positions ?? []) held.set(p.mint, Number(p.token_amount))
  for (const mint of [...positions.keys()]) if (!held.has(mint)) positions.delete(mint)
  for (const [mint, tokens] of held) {
    const pos = positions.get(mint)
    if (pos) pos.tokens = tokens
    else {
      const c = curves.get(mint)
      const pr = c ? price(c) : 0
      positions.set(mint, { tokens, entrySlot: slot, entryPrice: pr, peak: pr })
    }
  }
  for (const m of batch.marks ?? []) {
    let c = curves.get(m.mint)
    if (!c) { c = newCurve(null, null); curves.set(m.mint, c) }
    c.vq = Number(m.virtual_quote_reserves)
    c.vt = Number(m.virtual_token_reserves)
    c.rq = Number(m.real_quote_reserves)
  }
  const touched: string[] = []
  for (const e of batch.events ?? []) { applyEvent(e, slot); touched.push(e.mint) }

  const orders: Order[] = []
  const push = (o: Order) => { if (orders.length < maxOrders) orders.push(o) }

  // exits first: take profit, stop loss, time stop, trailing, shock
  for (const [mint, pos] of positions) {
    const c = curves.get(mint)
    if (!c || c.complete || pendingSells.has(mint) || pos.entryPrice <= 0) continue
    const pr = price(c)
    if (pr > pos.peak) pos.peak = pr
    const ret = pr / pos.entryPrice - 1
    const age = slot - pos.entrySlot
    const shock = age > P.minHoldSlots && c.fs > P.shockExit * Math.max(c.rq, 1)
    if (
      ret >= P.takeProfit || ret <= -P.stopLoss || age >= P.maxHoldSlots ||
      (ret > P.trailArm && pr < pos.peak * (1 - P.trailDrop)) || shock
    ) {
      push({
        side: 'sell', client_id: `s${++orderSeq}`, mint,
        token_amount: String(Math.floor(pos.tokens)), max_slippage_bps: P.slippageBps,
      })
      pendingSells.add(mint)
    }
  }

  // entries: rank candidates by net trailing flow over reserve
  let slotsFree = maxOpen - positions.size - pendingBuys.size
  if (slotsFree > 0) {
    const cand: Array<[number, string]> = []
    for (const mint of new Set(touched)) {
      const c = curves.get(mint)
      if (!c || c.complete || positions.has(mint) || pendingBuys.has(mint)) continue
      if (c.created === null || slot - c.created > P.maxAgeSlots) continue
      const growth = price(c) / CREATION_PRICE - 1
      if (growth < P.growthLo || growth > P.growthHi) continue
      if (c.rq < P.reserveLoSol * LAMPORTS || c.rq > P.reserveHiSol * LAMPORTS) continue
      if (c.buyers.size < P.minBuyers || c.trades < P.minTrades) continue
      if (c.fb <= 0 || c.fs / (c.fb + c.fs) > P.maxSellShare) continue
      if (c.devSell > P.devSellMaxSol * LAMPORTS) continue
      if (c.devBuy > P.devBuyMaxSol * LAMPORTS) continue
      if (c.maxBuy > P.maxBuyMaxSol * LAMPORTS) continue
      cand.push([(c.fb - c.fs) / Math.max(c.rq, 1), mint])
    }
    cand.sort((a, b) => b[0] - a[0])
    for (const [, mint] of cand) {
      if (slotsFree <= 0) break
      const c = curves.get(mint)!
      const amount = Math.floor(Math.min(c.rq * 0.01, P.stakeSol * LAMPORTS))
      if (amount < 10_000_000 || cash < amount + txFee) continue
      push({
        side: 'buy', client_id: `b${++orderSeq}`, mint,
        quote_lamports: String(amount), max_slippage_bps: P.slippageBps,
      })
      pendingBuys.add(mint)
      cash -= amount + txFee
      slotsFree -= 1
    }
  }
  return orders
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.type === 'hello') {
    cash = Number(msg.capital?.lamports ?? cash)
    maxOpen = msg.caps?.max_open_positions ?? maxOpen
    maxOrders = msg.caps?.max_orders_per_batch ?? maxOrders
    txFee = Number(msg.fees?.base_fee_lamports ?? 5000) +
      Number(msg.fees?.priority_fee_lamports ?? 100000)
  } else if (msg.type === 'batch') {
    const orders = onBatch(msg)
    process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n')
  }
})
