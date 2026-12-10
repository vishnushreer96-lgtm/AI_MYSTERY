
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

import { app } from "./app.js";
import * as caseRepository from "./db/caseRepository.js";
import { MockGenerator } from "./services/generation.js";
import type { StoredCase } from "./db/caseRepository.js";

afterEach(() => {
  vi.restoreAllMocks();
});

async function createStoredCase(
  status: "ready" | "completed" = "ready",
  accusation: StoredCase["accusation"] = null,
): Promise<StoredCase> {
  const game = await new MockGenerator().generate({
    scenario:
      "A fictional star chart disappears from a quiet observatory.",
    difficulty: "medium",
    tone: "classic_detective",
    length: "short",
  });

  return {
    caseId: "42",
    status,
    completedAt: status === "completed" ? new Date() : null,
    tone: "classic_detective",
    difficulty: "medium",
    length: "short",
    game,
    accusation,
  };
}

describe("API boundary with MariaDB repository", () => {
  it("returns a safe health envelope and request ID", async () => {
    const response = await request(app).get("/api/v1/health");

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("ok");
    expect(response.body.requestId).toBeTruthy();
    expect(JSON.stringify(response.body)).not.toContain("DB_PASSWORD");
  });

  it("rejects invalid creation input before calling generation", async () => {
    const response = await request(app)
      .post("/api/v1/cases")
      .send({
        scenario: "too short",
        ignored: true,
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("does not expose details for an invalid or missing case ID", async () => {
    const response = await request(app).get(
      "/api/v1/cases/not-a-case",
    );

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("stores a validated mystery before returning a spoiler-safe case", async () => {
    const save = vi
      .spyOn(caseRepository, "saveGeneratedCase")
      .mockResolvedValue("42");

    const response = await request(app)
      .post("/api/v1/cases")
      .send({
        scenario:
          "A fictional star chart disappears from a quiet observatory before a demonstration.",
      });

    expect(response.status).toBe(201);
    expect(response.body.data.caseId).toBe("42");
    expect(response.body.data.case.evidence).toHaveLength(7);

    const serialized = JSON.stringify(response.body.data.case);

    expect(serialized).not.toContain("culpritSuspectId");
    expect(serialized).not.toContain("privateClueSignificance");
    expect(save).toHaveBeenCalledOnce();
  });

  it("returns public-only evidence and withholds reveal until accusation", async () => {
    const stored = await createStoredCase("ready");

    const getCase = vi
      .spyOn(caseRepository, "getStoredCaseById")
      .mockResolvedValue(stored);

    const evidenceId = stored.game.evidence[0]!.id;

    const evidence = await request(app).get(
      `/api/v1/cases/${stored.caseId}/evidence/${evidenceId}`,
    );

    expect(evidence.status).toBe(200);

    expect(evidence.body.data).not.toHaveProperty(
      "privateClueSignificance",
    );

    expect(evidence.body.data).not.toHaveProperty(
      "privateSupportsSuspectIds",
    );

    const reveal = await request(app).get(
      `/api/v1/cases/${stored.caseId}/reveal`,
    );

    expect(reveal.status).toBe(403);

    expect(JSON.stringify(reveal.body)).not.toContain(
      stored.game.solution.culpritSuspectId,
    );

    expect(getCase).toHaveBeenCalled();
  });

  it("scores the final accusation and prevents a second accusation", async () => {
    const ready = await createStoredCase("ready");

    const culpritId = ready.game.solution.culpritSuspectId;

    const completed = await createStoredCase("completed", {
      suspectId: culpritId,
      correct: true,
      submittedAt: new Date(),
    });

    const submit = vi
      .spyOn(caseRepository, "submitFinalAccusation")
      .mockResolvedValueOnce({
        status: "submitted",
        correct: true,
      })
      .mockResolvedValueOnce({
        status: "already_completed",
      });

    const getCase = vi
      .spyOn(caseRepository, "getStoredCaseById")
      .mockResolvedValue(completed);

    const response = await request(app)
      .post(`/api/v1/cases/${ready.caseId}/accusation`)
      .send({
        suspectId: culpritId,
      });

    expect(response.status).toBe(200);
    expect(response.body.data.correct).toBe(true);

    expect(submit).toHaveBeenCalledWith(
      ready.caseId,
      culpritId,
    );

    expect(getCase).toHaveBeenCalledWith(ready.caseId);

    // A second accusation must be rejected.
    const second = await request(app)
      .post(`/api/v1/cases/${ready.caseId}/accusation`)
      .send({
        suspectId: ready.game.suspects[0]!.id,
      });

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe(
      "CASE_ALREADY_COMPLETED",
    );

    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("does not reveal the solution when the case is not completed", async () => {
    const stored = await createStoredCase("ready");

    vi.spyOn(caseRepository, "getStoredCaseById")
      .mockResolvedValue(stored);

    const response = await request(app).get(
      `/api/v1/cases/${stored.caseId}/reveal`,
    );

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CASE_NOT_COMPLETED");
  });
});
