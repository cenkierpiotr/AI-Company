import type { Queryable } from '../safety/counter-store.js';
import { DEFAULT_WORK_HOURS, parseWorkHours, type WorkHours } from './work-hours.js';

/** Godziny pracy z notification_prefs (0012); brak wiersza lub niepoprawna wartosc daje bezpieczne domyslne. */
export class PgNotificationPrefs {
  constructor(private readonly db: Queryable) {}
  async get(personId: string): Promise<WorkHours> {
    const r = await this.db.query('SELECT work_hours FROM notification_prefs WHERE person_id = $1', [personId]);
    if (r.rows.length === 0) return DEFAULT_WORK_HOURS;
    try {
      return parseWorkHours(r.rows[0]?.['work_hours']);
    } catch {
      return DEFAULT_WORK_HOURS;
    }
  }
}
