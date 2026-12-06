-- Pilot fix: sample the vote arrival time before waiting for the row lock,
-- so a vote received before the deadline is not rejected after lock contention.
CREATE OR REPLACE FUNCTION fox_review_pilot.cast_vote(
  p_period text, p_id text, p_reviewer text, p_decision text, p_opened_source boolean,
  p_kind text DEFAULT NULL, p_line integer DEFAULT NULL, p_quote text DEFAULT NULL, p_reason text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q fox_review_pilot.questions%ROWTYPE;
  received_at timestamptz;
BEGIN
  IF p_reviewer IS NULL OR p_reviewer !~ '^reviewer-[1-6]$' THEN RETURN 'not_assigned'; END IF;
  received_at := clock_timestamp();
  SELECT * INTO q FROM fox_review_pilot.questions WHERE period = p_period AND answer_id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_admitted'; END IF;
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

REVOKE EXECUTE ON FUNCTION fox_review_pilot.cast_vote(text, text, text, text, boolean, text, integer, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
