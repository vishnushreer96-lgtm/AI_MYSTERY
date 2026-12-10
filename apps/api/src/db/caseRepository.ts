
import type {
  GeneratedCase,
  CaseTone,
  CaseLength,
  Difficulty,
} from "@mystery/shared";
type CaseRow = {
  case_id: string | number | bigint;
  title: string;
  tone: CaseTone;
  difficulty: Difficulty;
  case_length: CaseLength;
  status: "ready" | "completed";
  setting_location: string;
  setting_date_label: string;
  briefing: string;
  event_summary: string;
  completed_at: Date | null;
};

type SuspectRow = {
  suspect_code: string;
  display_name: string;
  role: string;
  profile: string;
  public_motive: string;
  public_opportunity: string;
  alibi: string;
  public_description: string;
};

type EvidenceRow = {
  evidence_code: string;
  evidence_type: GeneratedCase["evidence"][number]["type"];
  title: string;
  summary: string;
  content: string;
  source_label: string;
  occurred_at: string | null;
  time_range_start: string | null;
  time_range_end: string | null;
  visual_status:
    | "not_requested"
    | "pending"
    | "ready"
    | "unavailable"
    | null;
  visual_provider: string | null;
  visual_asset_url: string | null;
  visual_alt_text: string | null;
  visual_simulated: boolean | number | null;
  private_clue_significance: string;
};

type EvidenceRelationRow = {
  evidence_code: string;
  suspect_code: string;
  relation_type: "supports" | "contradicts";
};

type TimelineRow = {
  event_code: string;
  event_time: string;
  event_description: string;
};

type TimelineEvidenceRow = {
  event_code: string;
  evidence_code: string;
};

type HintRow = {
  hint_number: number;
  hint_content: string;
};

type SolutionRow = {
  culprit_suspect_code: string;
  motive: string;
  method_summary: string;
  explanation: string;
};

type ReconstructionRow = {
  reconstruction_text: string;
};

type SolutionEvidenceRow = {
  evidence_code: string;
  relation_type: "evidence_link" | "red_herring";
  explanation: string;
};

type AccusationRow = {
  suspect_code: string;
  is_correct: boolean | number;
  submitted_at: Date;
};

export type StoredCase = {
  caseId: string;
  status: "ready" | "completed";
  completedAt: Date | null;
  tone: CaseTone;
  difficulty: Difficulty;
  length: CaseLength;
  game: GeneratedCase;
  accusation: {
    suspectId: string;
    correct: boolean;
    submittedAt: Date;
  } | null;
};

/**
 * Retrieves a complete case from normalized MariaDB tables.
 *
 * Returns null when the case does not exist.
 */
export async function getStoredCaseById(
  caseId: string,
): Promise<StoredCase | null> {
  const caseRows = await dbPool.query(
    `SELECT *
     FROM mystery_cases
     WHERE case_id = ?`,
    [caseId],
  ) as CaseRow[];

  const mainCase = caseRows[0];

  if (!mainCase) {
    return null;
  }

  // Retrieve related records.
  const [
    suspectRows,
    evidenceRows,
    evidenceRelationRows,
    timelineRows,
    timelineEvidenceRows,
    hintRows,
    solutionRows,
    reconstructionRows,
    solutionEvidenceRows,
    accusationRows,
  ] = await Promise.all([
    dbPool.query(
      `SELECT *
       FROM suspects
       WHERE case_id = ?
       ORDER BY display_order ASC`,
      [caseId],
    ) as Promise<SuspectRow[]>,

    dbPool.query(
      `SELECT *
       FROM evidence
       WHERE case_id = ?
       ORDER BY display_order ASC`,
      [caseId],
    ) as Promise<EvidenceRow[]>,

    dbPool.query(
      `SELECT evidence_code, suspect_code, relation_type
       FROM evidence_suspect_relations
       WHERE case_id = ?
       ORDER BY evidence_code, display_order ASC`,
      [caseId],
    ) as Promise<EvidenceRelationRow[]>,

    dbPool.query(
      `SELECT *
       FROM timeline_events
       WHERE case_id = ?
       ORDER BY display_order ASC`,
      [caseId],
    ) as Promise<TimelineRow[]>,

    dbPool.query(
      `SELECT event_code, evidence_code
       FROM timeline_event_evidence
       WHERE case_id = ?
       ORDER BY event_code, display_order ASC`,
      [caseId],
    ) as Promise<TimelineEvidenceRow[]>,

    dbPool.query(
      `SELECT hint_number, hint_content
       FROM hints
       WHERE case_id = ?
       ORDER BY hint_number ASC`,
      [caseId],
    ) as Promise<HintRow[]>,

    dbPool.query(
      `SELECT *
       FROM solutions
       WHERE case_id = ?`,
      [caseId],
    ) as Promise<SolutionRow[]>,

    dbPool.query(
      `SELECT reconstruction_text
       FROM solution_reconstruction_steps
       WHERE case_id = ?
       ORDER BY step_number ASC`,
      [caseId],
    ) as Promise<ReconstructionRow[]>,

    dbPool.query(
      `SELECT evidence_code, relation_type, explanation
       FROM solution_evidence_relations
       WHERE case_id = ?
       ORDER BY relation_type, display_order ASC`,
      [caseId],
    ) as Promise<SolutionEvidenceRow[]>,

    dbPool.query(
      `SELECT suspect_code, is_correct, submitted_at
       FROM accusations
       WHERE case_id = ?`,
      [caseId],
    ) as Promise<AccusationRow[]>,
  ]);

  // Reconstruct suspects.
  const suspects: GeneratedCase["suspects"] =
    suspectRows.map((row) => ({
      id: row.suspect_code,
      displayName: row.display_name,
      role: row.role,
      profile: row.profile,
      publicMotive: row.public_motive,
      publicOpportunity: row.public_opportunity,
      alibi: row.alibi,
      publicDescription: row.public_description,
    }));

  // Reconstruct evidence, including private clue relationships.
  const evidence: GeneratedCase["evidence"] =
    evidenceRows.map((row) => {
      const relations = evidenceRelationRows.filter(
        (relation) => relation.evidence_code === row.evidence_code,
      );

      const visual = row.visual_status
        ? {
            status: row.visual_status,
            ...(row.visual_provider
              ? { provider: row.visual_provider }
              : {}),
            ...(row.visual_asset_url
              ? { assetUrl: row.visual_asset_url }
              : {}),
            ...(row.visual_alt_text
              ? { altText: row.visual_alt_text }
              : {}),
            ...(row.visual_simulated !== null
              ? { simulated: Boolean(row.visual_simulated) }
              : {}),
          }
        : undefined;

      return {
        id: row.evidence_code,
        type: row.evidence_type,
        title: row.title,
        summary: row.summary,
        content: row.content,
        sourceLabel: row.source_label,

        ...(row.occurred_at !== null
          ? { occurredAt: row.occurred_at }
          : {}),

        ...(row.time_range_start !== null &&
        row.time_range_end !== null
          ? {
              timeRange: {
                start: row.time_range_start,
                end: row.time_range_end,
              },
            }
          : {}),

        ...(visual ? { visual } : {}),

        privateClueSignificance: row.private_clue_significance,

        privateSupportsSuspectIds: relations
          .filter((r) => r.relation_type === "supports")
          .map((r) => r.suspect_code),

        privateContradictsSuspectIds: relations
          .filter((r) => r.relation_type === "contradicts")
          .map((r) => r.suspect_code),
      };
    });

  // Reconstruct timeline.
  const timeline: GeneratedCase["timeline"] =
    timelineRows.map((row) => ({
      id: row.event_code,
      time: row.event_time,
      event: row.event_description,
      relatedEvidenceIds: timelineEvidenceRows
        .filter((link) => link.event_code === row.event_code)
        .map((link) => link.evidence_code),
    }));

  // Reconstruct hints.
  const hints = hintRows.map((row) => row.hint_content);

  // Retrieve the solution separately.
  const solutionRow = solutionRows[0];

  if (!solutionRow) {
    throw new Error("Stored case has no solution record.");
  }

  const solution: GeneratedCase["solution"] = {
    culpritSuspectId: solutionRow.culprit_suspect_code,
    motive: solutionRow.motive,
    methodSummary: solutionRow.method_summary,
    explanation: solutionRow.explanation,

    chronologicalReconstruction: reconstructionRows.map(
      (row) => row.reconstruction_text,
    ),

    evidenceLinks: solutionEvidenceRows
      .filter((row) => row.relation_type === "evidence_link")
      .map((row) => ({
        evidenceId: row.evidence_code,
        explanation: row.explanation,
      })),

    redHerrings: solutionEvidenceRows
      .filter((row) => row.relation_type === "red_herring")
      .map((row) => ({
        evidenceId: row.evidence_code,
        explanation: row.explanation,
      })),
  };

  // Reconstruct the original GeneratedCase structure.
  const game: GeneratedCase = {
    title: mainCase.title,
    setting: {
      location: mainCase.setting_location,
      dateLabel: mainCase.setting_date_label,
    },
    briefing: mainCase.briefing,
    eventSummary: mainCase.event_summary,
    suspects,
    evidence,
    timeline,
    hints: [
      hints[0] ?? "",
      hints[1] ?? "",
      hints[2] ?? "",
    ],
    solution,
  };

  const accusationRow = accusationRows[0];

  return {
    caseId: String(mainCase.case_id),
    status: mainCase.status,
    completedAt: mainCase.completed_at,
    tone: mainCase.tone,
    difficulty: mainCase.difficulty,
    length: mainCase.case_length,
    game,
    accusation: accusationRow
      ? {
          suspectId: accusationRow.suspect_code,
          correct: Boolean(accusationRow.is_correct),
          submittedAt: accusationRow.submitted_at,
        }
      : null,
  };
}
import { dbPool } from "./pool.js";

type GenerationMetadata = {
  provider: string;
  model: string;
  promptVersion: string;
  generatedAt: Date;
  validationAttempts: number;
};

type SaveCaseInput = {
  game: GeneratedCase;
  scenario: string;
  tone: CaseTone;
  difficulty: Difficulty;
  length: CaseLength;
  generation: GenerationMetadata;
};

/**
 * Saves a complete mystery case across all related MariaDB tables.
 *
 * Uses one InnoDB transaction:
 * - If every insert succeeds, commit the transaction.
 * - If any insert fails, roll back all changes.
 */
export async function saveGeneratedCase(
  input: SaveCaseInput,
): Promise<string> {
  const connection = await dbPool.getConnection();

  try {
    await connection.beginTransaction();

    const { game } = input;

    // 1. Insert the main mystery case.
    const caseResult = await connection.query(
      `INSERT INTO mystery_cases (
        title,
        scenario_seed,
        tone,
        difficulty,
        case_length,
        status,
        setting_location,
        setting_date_label,
        briefing,
        event_summary,
        generation_metadata
      ) VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?)`,
      [
        game.title,
        input.scenario,
        input.tone,
        input.difficulty,
        input.length,
        game.setting.location,
        game.setting.dateLabel,
        game.briefing,
        game.eventSummary,
        JSON.stringify(input.generation),
      ],
    );

    const caseId = String(caseResult.insertId);

    // 2. Insert suspects while preserving their original order.
    for (const [displayOrder, suspect] of game.suspects.entries()) {
      await connection.query(
        `INSERT INTO suspects (
          case_id,
          display_order,
          suspect_code,
          display_name,
          role,
          profile,
          public_motive,
          public_opportunity,
          alibi,
          public_description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          caseId,
          displayOrder + 1,
          suspect.id,
          suspect.displayName,
          suspect.role,
          suspect.profile,
          suspect.publicMotive,
          suspect.publicOpportunity,
          suspect.alibi,
          suspect.publicDescription,
        ],
      );
    }

    // 3. Insert evidence while preserving its original order.
    for (const [displayOrder, item] of game.evidence.entries()) {
      const visual = item.visual;

      await connection.query(
        `INSERT INTO evidence (
          case_id,
          display_order,
          evidence_code,
          evidence_type,
          title,
          summary,
          content,
          source_label,
          occurred_at,
          time_range_start,
          time_range_end,
          visual_status,
          visual_provider,
          visual_asset_url,
          visual_alt_text,
          visual_simulated,
          private_clue_significance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          caseId,
          displayOrder + 1,
          item.id,
          item.type,
          item.title,
          item.summary,
          item.content,
          item.sourceLabel,
          item.occurredAt ?? null,
          item.timeRange?.start ?? null,
          item.timeRange?.end ?? null,
          visual?.status ?? null,
          visual?.provider ?? null,
          visual?.assetUrl ?? null,
          visual?.altText ?? null,
          visual?.simulated ?? null,
          item.privateClueSignificance,
        ],
      );

      // 4. Store evidence relationships that support suspects.
      for (
        const [displayOrder, suspectId] of
        item.privateSupportsSuspectIds.entries()
      ) {
        await connection.query(
          `INSERT INTO evidence_suspect_relations (
            case_id,
            evidence_code,
            suspect_code,
            relation_type,
            display_order
          ) VALUES (?, ?, ?, 'supports', ?)`,
          [
            caseId,
            item.id,
            suspectId,
            displayOrder + 1,
          ],
        );
      }

      // Store evidence relationships that contradict suspects.
      for (
        const [displayOrder, suspectId] of
        item.privateContradictsSuspectIds.entries()
      ) {
        await connection.query(
          `INSERT INTO evidence_suspect_relations (
            case_id,
            evidence_code,
            suspect_code,
            relation_type,
            display_order
          ) VALUES (?, ?, ?, 'contradicts', ?)`,
          [
            caseId,
            item.id,
            suspectId,
            displayOrder + 1,
          ],
        );
      }
    }

    // 5. Insert timeline events.
    for (const [displayOrder, event] of game.timeline.entries()) {
      await connection.query(
        `INSERT INTO timeline_events (
          case_id,
          display_order,
          event_code,
          event_time,
          event_description
        ) VALUES (?, ?, ?, ?, ?)`,
        [
          caseId,
          displayOrder + 1,
          event.id,
          event.time,
          event.event,
        ],
      );

      // 6. Connect timeline events with their related evidence.
      for (
        const [linkOrder, evidenceId] of
        event.relatedEvidenceIds.entries()
      ) {
        await connection.query(
          `INSERT INTO timeline_event_evidence (
            case_id,
            event_code,
            evidence_code,
            display_order
          ) VALUES (?, ?, ?, ?)`,
          [
            caseId,
            event.id,
            evidenceId,
            linkOrder + 1,
          ],
        );
      }
    }

    // 7. Insert hints.
    for (let i = 0; i < game.hints.length; i++) {
      await connection.query(
        `INSERT INTO hints (
          case_id,
          hint_number,
          hint_content
        ) VALUES (?, ?, ?)`,
        [
          caseId,
          i + 1,
          game.hints[i],
        ],
      );
    }

    // 8. Insert the private solution.
    const solution = game.solution;

    await connection.query(
      `INSERT INTO solutions (
        case_id,
        culprit_suspect_code,
        motive,
        method_summary,
        explanation
      ) VALUES (?, ?, ?, ?, ?)`,
      [
        caseId,
        solution.culpritSuspectId,
        solution.motive,
        solution.methodSummary,
        solution.explanation,
      ],
    );

    // 9. Insert chronological reconstruction steps.
    for (
      let i = 0;
      i < solution.chronologicalReconstruction.length;
      i++
    ) {
      await connection.query(
        `INSERT INTO solution_reconstruction_steps (
          case_id,
          step_number,
          reconstruction_text
        ) VALUES (?, ?, ?)`,
        [
          caseId,
          i + 1,
          solution.chronologicalReconstruction[i],
        ],
      );
    }

    // 10. Insert supporting evidence relationships.
    for (
      const [displayOrder, link] of
      solution.evidenceLinks.entries()
    ) {
      await connection.query(
        `INSERT INTO solution_evidence_relations (
          case_id,
          evidence_code,
          relation_type,
          explanation,
          display_order
        ) VALUES (?, ?, 'evidence_link', ?, ?)`,
        [
          caseId,
          link.evidenceId,
          link.explanation,
          displayOrder + 1,
        ],
      );
    }

    // 11. Insert red herrings.
    for (
      const [displayOrder, item] of
      solution.redHerrings.entries()
    ) {
      await connection.query(
        `INSERT INTO solution_evidence_relations (
          case_id,
          evidence_code,
          relation_type,
          explanation,
          display_order
        ) VALUES (?, ?, 'red_herring', ?, ?)`,
        [
          caseId,
          item.evidenceId,
          item.explanation,
          displayOrder + 1,
        ],
      );
    }

    // All records were inserted successfully.
    await connection.commit();

    return caseId;
  } catch (error) {
    // Roll back every insert if any operation fails.
    try {
      await connection.rollback();
    } catch {
      // Preserve the original error.
    }

    throw error;
  } finally {
    connection.release();
  }
}

export type AccusationResult =
  | { status: "submitted"; correct: boolean }
  | { status: "not_found" }
  | { status: "already_completed" }
  | { status: "invalid_suspect" };

/**
 * Submits exactly one final accusation per mystery case.
 *
 * The parent case row is locked with SELECT FOR UPDATE.
 * This prevents concurrent requests from submitting
 * multiple final accusations for the same case.
 */
export async function submitFinalAccusation(
  caseId: string,
  suspectId: string,
): Promise<AccusationResult> {
  const connection = await dbPool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. Lock the parent case row.
    const caseRows = await connection.query(
      `SELECT status
       FROM mystery_cases
       WHERE case_id = ?
       FOR UPDATE`,
      [caseId],
    ) as Array<{ status: "ready" | "completed" }>;

    const existingCase = caseRows[0];

    if (!existingCase) {
      await connection.rollback();
      return { status: "not_found" };
    }

    // 2. Prevent another final accusation.
    if (existingCase.status === "completed") {
      await connection.rollback();
      return { status: "already_completed" };
    }

    // 3. Check that the selected suspect belongs to this case.
    const suspectRows = await connection.query(
      `SELECT suspect_code
       FROM suspects
       WHERE case_id = ?
         AND suspect_code = ?`,
      [caseId, suspectId],
    ) as Array<{ suspect_code: string }>;

    if (suspectRows.length === 0) {
      await connection.rollback();
      return { status: "invalid_suspect" };
    }

    // 4. Retrieve the actual culprit.
    const solutionRows = await connection.query(
      `SELECT culprit_suspect_code
       FROM solutions
       WHERE case_id = ?`,
      [caseId],
    ) as Array<{ culprit_suspect_code: string }>;

    const solution = solutionRows[0];

    if (!solution) {
      throw new Error("Solution record not found for case.");
    }

    const correct = solution.culprit_suspect_code === suspectId;

    // 5. Save the accusation.
    await connection.query(
      `INSERT INTO accusations (
        case_id,
        suspect_code,
        is_correct,
        submitted_at
      ) VALUES (?, ?, ?, CURRENT_TIMESTAMP(3))`,
      [caseId, suspectId, correct],
    );

    // 6. Mark the case completed.
    await connection.query(
      `UPDATE mystery_cases
       SET status = 'completed',
           completed_at = CURRENT_TIMESTAMP(3)
       WHERE case_id = ?`,
      [caseId],
    );

    // 7. Commit both changes atomically.
    await connection.commit();

    return {
      status: "submitted",
      correct,
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // Preserve the original error.
    }

    throw error;
  } finally {
    connection.release();
  }
}
