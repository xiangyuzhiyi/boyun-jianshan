-- Synthetic pilot only. All state lives outside public and the existing question bank.
CREATE SCHEMA fox_review_pilot;
REVOKE ALL ON SCHEMA fox_review_pilot FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE fox_review_pilot.questions (
  period text NOT NULL CHECK (period ~ '^test-[a-z0-9-]{1,48}$'),
  answer_id text NOT NULL CHECK (answer_id ~ '^test-[1-9][0-9]{0,29}$'),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 240),
  summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 500),
  source_lines text[] NOT NULL CHECK (cardinality(source_lines) BETWEEN 1 AND 8 AND array_position(source_lines, NULL) IS NULL),
  approved_evidence jsonb NOT NULL CHECK (jsonb_typeof(approved_evidence) = 'array'),
  screening text NOT NULL CHECK (screening IN ('explicit_promotion', 'advertorial_promotion', 'non_promotion', 'uncertain')),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closes_at timestamptz NOT NULL,
  sealed_at timestamptz,
  outcome text CHECK (outcome IN ('qualified', 'low_turnout', 'no_promotion', 'disputed', 'evidence_conflict', 'insufficient_evidence')),
  tally jsonb,
  winning_evidence jsonb,
  PRIMARY KEY (period, answer_id),
  CHECK (closes_at >= opened_at),
  CHECK ((sealed_at IS NULL AND outcome IS NULL AND tally IS NULL) OR (sealed_at >= closes_at AND outcome IS NOT NULL AND tally IS NOT NULL)),
  CHECK ((outcome IS NOT DISTINCT FROM 'qualified') = (winning_evidence IS NOT NULL))
);

CREATE TABLE fox_review_pilot.votes (
  period text NOT NULL,
  answer_id text NOT NULL,
  reviewer text NOT NULL CHECK (reviewer ~ '^reviewer-[1-6]$'),
  decision text NOT NULL CHECK (decision IN ('yes', 'no', 'unsure')),
  evidence_kind text CHECK (evidence_kind IN ('purchase', 'registration', 'contact', 'consultation')),
  source_line integer CHECK (source_line BETWEEN 1 AND 8),
  quote text CHECK (char_length(btrim(quote)) BETWEEN 1 AND 120),
  abstain_reason text CHECK (abstain_reason IN ('unavailable', 'insufficient', 'ambiguous')),
  voted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (period, answer_id, reviewer),
  FOREIGN KEY (period, answer_id) REFERENCES fox_review_pilot.questions,
  CHECK ((decision = 'yes') = (evidence_kind IS NOT NULL AND source_line IS NOT NULL AND quote IS NOT NULL)),
  CHECK (decision = 'yes' OR (evidence_kind IS NULL AND source_line IS NULL AND quote IS NULL)),
  CHECK ((decision = 'unsure') = (abstain_reason IS NOT NULL))
);

CREATE TABLE fox_review_pilot.notices (
  period text NOT NULL,
  answer_id text NOT NULL,
  summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 240),
  source_line integer NOT NULL CHECK (source_line > 0),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY (period, answer_id),
  FOREIGN KEY (period, answer_id) REFERENCES fox_review_pilot.questions,
  CHECK (revoked_at IS NULL OR revoked_at >= published_at)
);
CREATE UNIQUE INDEX one_active_notice_per_answer ON fox_review_pilot.notices (answer_id) WHERE revoked_at IS NULL;

ALTER TABLE fox_review_pilot.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_review_pilot.votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_review_pilot.notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fox_review_pilot FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION fox_review_pilot.cast_vote(
  p_period text, p_id text, p_reviewer text, p_decision text, p_opened_source boolean,
  p_kind text DEFAULT NULL, p_line integer DEFAULT NULL, p_quote text DEFAULT NULL, p_reason text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q fox_review_pilot.questions%ROWTYPE;
  received_at timestamptz;
BEGIN
  IF p_reviewer IS NULL OR p_reviewer !~ '^reviewer-[1-6]$' THEN RETURN 'not_assigned'; END IF;
  SELECT * INTO q FROM fox_review_pilot.questions WHERE period = p_period AND answer_id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_admitted'; END IF;
  received_at := clock_timestamp();
  IF q.sealed_at IS NOT NULL OR received_at >= q.closes_at THEN RETURN 'closed'; END IF;
  IF EXISTS (SELECT 1 FROM fox_review_pilot.votes WHERE period = p_period AND answer_id = p_id AND reviewer = p_reviewer) THEN
    RETURN 'duplicate';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('yes', 'no', 'unsure') THEN RETURN 'invalid_choice'; END IF;
  IF p_decision <> 'unsure' AND p_opened_source IS NOT TRUE THEN RETURN 'open_source_first'; END IF;
  IF p_decision = 'yes' AND (p_kind IS NULL OR p_kind NOT IN ('purchase', 'registration', 'contact', 'consultation')
    OR p_line IS NULL OR q.source_lines[p_line] IS NULL OR p_quote IS NULL
    OR char_length(btrim(p_quote)) NOT BETWEEN 1 AND 120 OR strpos(q.source_lines[p_line], btrim(p_quote)) = 0) THEN
    RETURN 'invalid_evidence';
  END IF;
  IF p_decision = 'unsure' AND (p_reason IS NULL OR p_reason NOT IN ('unavailable', 'insufficient', 'ambiguous')) THEN
    RETURN 'invalid_reason';
  END IF;
  INSERT INTO fox_review_pilot.votes (period, answer_id, reviewer, decision, evidence_kind, source_line, quote, abstain_reason, voted_at)
  VALUES (p_period, p_id, p_reviewer, p_decision,
    CASE WHEN p_decision = 'yes' THEN p_kind END, CASE WHEN p_decision = 'yes' THEN p_line END,
    CASE WHEN p_decision = 'yes' THEN btrim(p_quote) END, CASE WHEN p_decision = 'unsure' THEN p_reason END, received_at)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  RETURN 'accepted';
END;
$$;

CREATE FUNCTION fox_review_pilot.seal(p_period text, p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q fox_review_pilot.questions%ROWTYPE;
  yes_count integer;
  no_count integer;
  unsure_count integer;
  claimed_sites integer;
  matching_votes integer := 0;
  evidence jsonb;
  result text;
BEGIN
  SELECT * INTO q FROM fox_review_pilot.questions WHERE period = p_period AND answer_id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_admitted'); END IF;
  IF q.sealed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', q.outcome, 'tally', q.tally, 'evidence', q.winning_evidence);
  END IF;
  IF clock_timestamp() < q.closes_at THEN RETURN jsonb_build_object('status', 'open'); END IF;

  SELECT count(*) FILTER (WHERE decision = 'yes'), count(*) FILTER (WHERE decision = 'no'),
         count(*) FILTER (WHERE decision = 'unsure'),
         count(DISTINCT (source_line, evidence_kind)) FILTER (WHERE decision = 'yes')
  INTO yes_count, no_count, unsure_count, claimed_sites
  FROM fox_review_pilot.votes WHERE period = p_period AND answer_id = p_id;

  SELECT clue, count(DISTINCT vote.reviewer) INTO evidence, matching_votes
  FROM jsonb_array_elements(q.approved_evidence) AS entries(clue)
  JOIN fox_review_pilot.votes AS vote ON vote.period = p_period AND vote.answer_id = p_id
    AND vote.decision = 'yes' AND vote.source_line = CASE WHEN clue->>'line' ~ '^[1-8]$' THEN (clue->>'line')::integer END
    AND vote.evidence_kind = clue->>'kind'
    AND char_length(btrim(clue->>'anchor')) BETWEEN 1 AND 120 AND strpos(vote.quote, clue->>'anchor') > 0
  WHERE char_length(btrim(clue->>'note')) BETWEEN 1 AND 240
  GROUP BY clue ORDER BY count(DISTINCT vote.reviewer) DESC, clue->>'anchor' LIMIT 1;

  -- Counts and thresholds are specific to this synthetic pilot, not production policy.
  result := CASE
    WHEN yes_count + no_count < 3 THEN 'low_turnout'
    WHEN yes_count = 0 THEN 'no_promotion'
    WHEN yes_count * 3 < (yes_count + no_count) * 2 THEN 'disputed'
    WHEN claimed_sites > 1 THEN 'evidence_conflict'
    WHEN coalesce(matching_votes, 0) < 2 THEN 'insufficient_evidence'
    WHEN matching_votes < yes_count THEN 'evidence_conflict'
    ELSE 'qualified'
  END;
  q.tally := jsonb_build_object('yes', yes_count, 'no', no_count, 'unsure', unsure_count,
    'valid', yes_count + no_count, 'sameEvidence', coalesce(matching_votes, 0));
  UPDATE fox_review_pilot.questions SET sealed_at = clock_timestamp(), outcome = result,
    tally = q.tally, winning_evidence = CASE WHEN result = 'qualified' THEN evidence END
  WHERE period = p_period AND answer_id = p_id;
  RETURN jsonb_build_object('status', result, 'tally', q.tally,
    'evidence', CASE WHEN result = 'qualified' THEN evidence END);
END;
$$;

CREATE FUNCTION fox_review_pilot.publish_notice(p_period text, p_id text, p_summary text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE q fox_review_pilot.questions%ROWTYPE;
BEGIN
  SELECT * INTO q FROM fox_review_pilot.questions WHERE period = p_period AND answer_id = p_id FOR UPDATE;
  IF NOT FOUND OR q.outcome IS DISTINCT FROM 'qualified' THEN RETURN 'not_qualified'; END IF;
  IF EXISTS (SELECT 1 FROM fox_review_pilot.notices WHERE period = p_period AND answer_id = p_id AND revoked_at IS NOT NULL) THEN
    RETURN 'revoked';
  END IF;
  IF p_summary IS NULL OR p_summary IS DISTINCT FROM (q.winning_evidence->>'note') THEN RETURN 'invalid_summary'; END IF;
  INSERT INTO fox_review_pilot.notices (period, answer_id, summary, source_line)
  VALUES (p_period, p_id, p_summary, (q.winning_evidence->>'line')::integer)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN 'published'; END IF;
  IF EXISTS (SELECT 1 FROM fox_review_pilot.notices WHERE period = p_period AND answer_id = p_id) THEN
    RETURN 'published';
  END IF;
  RETURN 'another_period_active';
END;
$$;

CREATE FUNCTION fox_review_pilot.withdraw_notice(p_period text, p_id text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM fox_review_pilot.questions WHERE period = p_period AND answer_id = p_id FOR UPDATE;
  UPDATE fox_review_pilot.notices SET revoked_at = greatest(clock_timestamp(), published_at)
  WHERE period = p_period AND answer_id = p_id AND revoked_at IS NULL;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION fox_review_pilot.search_answers(p_query text, p_feed jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  WITH collected AS (
    SELECT DISTINCT ON (q.answer_id) q.answer_id, q.title, q.summary
    FROM fox_review_pilot.questions q
    WHERE length(btrim(p_query)) BETWEEN 1 AND 80
      AND strpos(lower(q.title || ' ' || q.summary), lower(btrim(p_query))) > 0
    ORDER BY q.answer_id, q.opened_at DESC, q.period
  ), inputs AS (
    SELECT entry.value->>'answerId' AS answer_id, entry.value->>'title' AS title,
      entry.value->>'summary' AS summary, entry.value->>'sourceUrl' AS source_url,
      entry.value->'matchable' = 'true'::jsonb AS matchable, entry.ordinality AS position
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_feed) = 'array' THEN p_feed ELSE '[]'::jsonb END)
      WITH ORDINALITY AS entry(value, ordinality)
    WHERE entry.ordinality <= 10 AND length(btrim(p_query)) BETWEEN 1 AND 80
    UNION ALL
    SELECT c.answer_id, c.title, c.summary, NULL::text, true, row_number() OVER (ORDER BY c.answer_id)
    FROM collected c WHERE p_feed IS NULL
  )
  SELECT jsonb_build_object('scope', CASE WHEN p_feed IS NULL THEN 'collected' ELSE 'upstream' END,
    'items', coalesce(jsonb_agg(jsonb_build_object('answerId', i.answer_id, 'title', i.title, 'summary', i.summary,
      'sourceUrl', i.source_url,
      'notice', CASE WHEN n.answer_id IS NOT NULL THEN jsonb_build_object('summary', n.summary, 'line', n.source_line) END
    ) ORDER BY i.position), '[]'::jsonb))
  FROM inputs i LEFT JOIN fox_review_pilot.notices n ON i.matchable AND n.answer_id = i.answer_id AND n.revoked_at IS NULL;
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA fox_review_pilot FROM PUBLIC, anon, authenticated, service_role;
