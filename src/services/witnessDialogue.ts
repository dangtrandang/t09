export interface WitnessKnowledgeRecord {
  resident_id: string;
  resident_name: string;
  role: string;
  was_present: boolean;
  knows_facts: string[];
  alibi_claim: string;
  is_deceptive: boolean;
  motivation: string;
}

export interface WitnessStatement {
  resident_id: string;
  resident_name: string;
  role: string;
  was_present: boolean;
  alibi_claim: string;
  statement_text: string;
  key_observations: string[];
  questioned_at_utc_ms: number;
}

/**
 * Facts-First witness dialogue renderer.
 * Strictly grounded in witness_knowledge[] so witnesses who were not present
 * never fabricate unseen truth, and deceptive suspects only present their scripted alibi.
 */
export function buildWitnessStatement(
  knowledge: WitnessKnowledgeRecord,
  questionedAtUtcMs: number,
): WitnessStatement {
  const observations = knowledge.was_present ? [...knowledge.knows_facts] : [];

  let statementText: string;
  if (knowledge.is_deceptive) {
    statementText = `"${knowledge.alibi_claim} Tôi không dính dáng gì tới chuyện xảy ra đêm qua. ${observations[0] ?? 'Lúc đó hành lang rất tối, tôi không để ý ai khác.'}"`;
  } else if (!knowledge.was_present) {
    statementText = `"${knowledge.alibi_claim} Tôi không có mặt ở khu vực đó lúc xảy ra sự việc nên không thể khẳng định ai đã làm."`;
  } else {
    const joined = observations.join(' ');
    statementText = `"${knowledge.alibi_claim} ${joined}"`;
  }

  return {
    resident_id: knowledge.resident_id,
    resident_name: knowledge.resident_name,
    role: knowledge.role,
    was_present: knowledge.was_present,
    alibi_claim: knowledge.alibi_claim,
    statement_text: statementText,
    key_observations: observations,
    questioned_at_utc_ms: questionedAtUtcMs,
  };
}
