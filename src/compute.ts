import type { LatLon } from './engine/geo';
import { UnreachableError } from './engine/planner';
import { buildStations, chargerChain, paysTeslaRate, planTrip, type TripOptions, type TripRequest, type TripResult } from './engine/trip';
import type { FeedStation, Station } from './engine/pricing';

export type Ask =
  | { type: 'stations'; state: string; list: FeedStation[] }
  | { type: 'plan'; req: TripRequest }
  | { type: 'chain'; from: LatLon; to: LatLon; options: TripOptions; avoided: number[]; known?: Record<string, number>; margin?: number }
  | { type: 'all'; teslaMember: boolean };
export type PlanAnswer = { ok: true; result: TripResult } | { ok: false; reachKm: number };

/** The heavy part, kept free of the page so it can run in a worker, in tests, or directly. */
export class Compute {
  private feed = new Map<number | string, FeedStation>();
  private built: { member: boolean; list: Station[] } | undefined;

  private stations(member: boolean): Station[] {
    if (this.built?.member !== member) this.built = { member, list: buildStations([...this.feed.values()], member) };
    return this.built.list;
  }

  answer(a: Ask): unknown {
    switch (a.type) {
      case 'stations':
        for (const s of a.list) this.feed.set(s.nrel_id ?? s.station_ref ?? `${s.lat},${s.lon}`, s);
        this.built = undefined;
        return true;
      case 'all': return this.stations(a.teslaMember);
      case 'plan':
        try { return { ok: true, result: planTrip(a.req, this.stations(paysTeslaRate(a.req.options))) } satisfies PlanAnswer; }
        catch (e) { if (e instanceof UnreachableError) return { ok: false, reachKm: e.maxReachKm } satisfies PlanAnswer; throw e; }
      case 'chain': return chargerChain(a.from, a.to, this.stations(paysTeslaRate(a.options)), a.options, a.avoided, a.known, a.margin);
    }
  }
}
