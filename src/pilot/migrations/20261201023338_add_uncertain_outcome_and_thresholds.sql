-- Pilot V2: an unsure-majority question stays in the bank with a durable mark;
-- promotion requires 5 valid votes, a two-thirds share and 3 reviewers on one clue.
ALTER TABLE fox_review_pilot.questions ADD COLUMN unsure_majority boolean NOT NULL DEFAULT false;
ALTER TABLE fox_review_pilot.questions ADD CONSTRAINT questions_unsure_majority_check
  CHECK (NOT unsure_majority OR outcome = 'low_turnout');

CREATE OR REPLACE FUNCTION fox_review_pilot.seal(p_period text, p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q fox_review_pilot.questions%ROWTYPE;
  yes_count integer;
  no_count integer;
  unsure_count integer;
  total_count integer;
  claimed_sites integer;
  matching_votes integer := 0;
  evidence jsonb;
  result text;
  unsure_majority boolean := false;
BEGIN
  SELECT * INTO q FROM fox_review_pilot.questions WHERE period = p_period AND answer_id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_admitted'); END IF;
  IF q.sealed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', CASE WHEN q.unsure_majority THEN 'uncertain' ELSE q.outcome END,
      'tally', q.tally, 'evidence', q.winning_evidence);
  END IF;
  IF clock_timestamp() < q.closes_at THEN RETURN jsonb_build_object('status', 'open'); END IF;

  SELECT count(*) FILTER (WHERE decision = 'yes'), count(*) FILTER (WHERE decision = 'no'),
         count(*) FILTER (WHERE decision = 'unsure'), count(*),
         count(DISTINCT (source_line, evidence_kind)) FILTER (WHERE decision = 'yes')
  INTO yes_count, no_count, unsure_count, total_count, claimed_sites
  FROM fox_review_pilot.votes WHERE period = p_period AND answer_id = p_id;

  SELECT clue, count(DISTINCT vote.reviewer) INTO evidence, matching_votes
  FROM jsonb_array_elements(q.approved_evidence) AS entries(clue)
  JOIN fox_review_pilot.votes AS vote ON vote.period = p_period AND vote.answer_id = p_id
    AND vote.decision = 'yes' AND vote.source_line = CASE WHEN clue->>'line' ~ '^[1-8]$' THEN (clue->>'line')::integer END
    AND vote.evidence_kind = clue->>'kind'
    AND char_length(btrim(clue->>'anchor')) BETWEEN 1 AND 120 AND strpos(vote.quote, clue->>'anchor') > 0
  WHERE char_length(btrim(clue->>'note')) BETWEEN 1 AND 240
  GROUP BY clue ORDER BY count(DISTINCT vote.reviewer) DESC, clue->>'anchor' LIMIT 1;

  -- Unsure as the largest option is recorded as its own mark, not deleted.
  unsure_majority := total_count > 0 AND unsure_count > yes_count AND unsure_count > no_count;

  -- Pilot parameters, not production policy.
  result := CASE
    WHEN unsure_majority THEN 'low_turnout'
    WHEN yes_count + no_count < 5 THEN 'low_turnout'
    WHEN yes_count = 0 THEN 'no_promotion'
    WHEN yes_count * 3 < (yes_count + no_count) * 2 THEN 'disputed'
    WHEN claimed_sites > 1 THEN 'evidence_conflict'
    WHEN coalesce(matching_votes, 0) < 3 THEN 'insufficient_evidence'
    WHEN matching_votes < yes_count THEN 'evidence_conflict'
    ELSE 'qualified'
  END;
  q.tally := jsonb_build_object('yes', yes_count, 'no', no_count, 'unsure', unsure_count,
    'valid', yes_count + no_count, 'total', total_count, 'unsureMajority', unsure_majority,
    'sameEvidence', coalesce(matching_votes, 0));
  UPDATE fox_review_pilot.questions SET sealed_at = clock_timestamp(), outcome = result,
    tally = q.tally, unsure_majority = unsure_majority,
    winning_evidence = CASE WHEN result = 'qualified' THEN evidence END
  WHERE period = p_period AND answer_id = p_id;
  RETURN jsonb_build_object('status', CASE WHEN unsure_majority THEN 'uncertain' ELSE result END,
    'tally', q.tally, 'evidence', CASE WHEN result = 'qualified' THEN evidence END);
END;
$$;

REVOKE EXECUTE ON FUNCTION fox_review_pilot.seal(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
