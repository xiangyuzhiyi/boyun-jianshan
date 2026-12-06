import { fixtureModel, sample } from './fixture.mjs';

const schema = 'fox_review_pilot';

// This controller accepts only synthetic identities and a fixed synthetic answer.
export function createPilot(db, { period, model = fixtureModel }) {
  async function value(sql, params = []) {
    const { rows } = await db.query(sql, params);
    return rows[0]?.value;
  }

  return {
    async admit() {
      const screening = await model.screen({ title: sample.title, summary: sample.summary });
      const added = await value(`INSERT INTO ${schema}.questions
        (period, answer_id, title, summary, source_lines, approved_evidence, screening, closes_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '10 minutes')
        ON CONFLICT DO NOTHING RETURNING true AS value`,
      [period, sample.id, sample.title, sample.summary, sample.lines, JSON.stringify(sample.evidence), screening]);
      return added ? 'admitted' : 'already_admitted';
    },

    async reviewCard() {
      return value(`SELECT jsonb_build_object('title', title, 'summary', summary,
        'closesAt', closes_at, 'open', sealed_at IS NULL AND clock_timestamp() < closes_at) AS value
        FROM ${schema}.questions WHERE period=$1 AND answer_id=$2`, [period, sample.id]);
    },

    async vote(reviewer, vote) {
      return value(`SELECT ${schema}.cast_vote($1,$2,$3,$4,$5,$6,$7,$8,$9) AS value`,
        [period, sample.id, reviewer, vote.decision, vote.openedSource,
          vote.kind ?? null, vote.line ?? null, vote.quote ?? null, vote.reason ?? null]);
    },

    async seal() {
      const result = await value(`SELECT ${schema}.seal($1,$2) AS value`, [period, sample.id]);
      if (result.status !== 'qualified') return result;
      try {
        const { line, kind, anchor } = result.evidence;
        const summary = await model.summarize({ line, kind, anchor });
        const notice = await value(`SELECT ${schema}.publish_notice($1,$2,$3) AS value`, [period, sample.id, summary]);
        return { ...result, notice };
      } catch {
        return { ...result, notice: 'summary_failed' };
      }
    },

    // Test controls never take the current time or the expiry value from a voter.
    async advanceToDeadline() {
      await db.query(`UPDATE ${schema}.questions SET closes_at=greatest(opened_at, clock_timestamp())
        WHERE period=$1 AND answer_id=$2 AND sealed_at IS NULL AND closes_at > clock_timestamp()`, [period, sample.id]);
    },

    async withdraw() {
      return value(`SELECT ${schema}.withdraw_notice($1,$2) AS value`, [period, sample.id]);
    },

    async search(query, provider) {
      const term = query.trim();
      if (!term || term.length > 80) return { scope: 'collected', items: [] };
      let feed = null;
      if (provider) {
        try {
          const results = await provider(term);
          if (!Array.isArray(results)) throw new Error('Search provider unavailable');
          feed = results;
        } catch {
          // Source unavailable: preserve the collected search, including its current notice state.
        }
      }
      return value(`SELECT ${schema}.search_answers($1,$2) AS value`,
        [term, feed === null ? null : JSON.stringify(feed)]);
    }
  };
}
