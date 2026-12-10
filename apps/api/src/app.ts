
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";

import {
  createCaseSchema,
  hintSchema,
  accusationSchema,
  evidenceMinimum,
} from "@mystery/shared";

import { env } from "./config/env.js";

import {
  saveGeneratedCase,
  getStoredCaseById,
  submitFinalAccusation,
} from "./db/caseRepository.js";

import { generateValidated, generator } from "./services/generation.js";

import {
  caseDto,
  evidenceDto,
  revealDto,
} from "./utils/dto.js";

export const app = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");

// Request identification.
app.use((req, res, next) => {
  const id = randomUUID();
  res.locals.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
});

app.use(helmet());

app.use(
  cors({
    origin: env.CLIENT_ORIGIN,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type"],
  }),
);

app.use(express.json({ limit: "16kb", strict: true }));

// API rate limiting.
app.use(
  "/api/v1",
  rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) =>
      fail(
        res,
        429,
        "RATE_LIMITED",
        "Too many requests. Please try again later.",
      ),
  }),
);

// Request logging.
app.use((req, res, next) => {
  res.locals.startedAt = Date.now();

  console.info(
    JSON.stringify({
      requestId: res.locals.requestId,
      method: req.method,
      path: req.path,
    }),
  );

  next();
});

// Standard success response.
function ok(
  res: express.Response,
  data: unknown,
  status = 200,
) {
  return res
    .status(status)
    .json({
      success: true,
      data,
      requestId: res.locals.requestId,
    });
}

// Standard error response.
function fail(
  res: express.Response,
  status: number,
  code: string,
  message: string,
  details: unknown[] = [],
) {
  return res.status(status).json({
    success: false,
    error: {
      code,
      message,
      details,
    },
    requestId: res.locals.requestId,
  });
}

// MariaDB uses numeric BIGINT case IDs.
function validId(id: string) {
  return /^[1-9]\d{0,19}$/.test(id);
}

function asyncRoute(fn: express.RequestHandler): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function containsPersonalData(text: string) {
  return (
    /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(text) ||
    /\b(?:\+?\d[\d\s().-]{7,}\d)\b/.test(text) ||
    /(?:^|\s)@[A-Za-z0-9_.]{3,}/.test(text)
  );
}

function containsDisallowedContent(text: string) {
  return /\b(?:graphic gore|explicit sexual|sexual assault|torture instructions|how to build a bomb)\b/i.test(
    text,
  );
}

// HEALTH CHECK
app.get("/api/v1/health", (_req, res) =>
  ok(res, { status: "ok" }),
);

// CREATE A NEW MYSTERY CASE
app.post(
  "/api/v1/cases",
  asyncRoute(async (req, res) => {
    const parsed = createCaseSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        "Please enter a scenario between 30 and 1500 characters and choose valid case options.",
        parsed.error.issues,
      );
    }

    if (containsPersonalData(parsed.data.scenario)) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        "Please remove real contact details and fictionalize the scenario before creating a case.",
      );
    }

    if (containsDisallowedContent(parsed.data.scenario)) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        "Please use a non-graphic fictional premise suitable for a general audience.",
      );
    }

    let generated: Awaited<ReturnType<typeof generateValidated>>;

    try {
      generated = await generateValidated(parsed.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";

      if (message === "AI_QUOTA_EXCEEDED") {
        return fail(
          res,
          429,
          "AI_QUOTA_EXCEEDED",
          "Daily AI generation limit reached. Please try again after your quota resets.",
        );
      }

      if (message === "AI_TEMPORARILY_UNAVAILABLE") {
        return fail(
          res,
          503,
          "AI_TEMPORARILY_UNAVAILABLE",
          "Gemini is temporarily experiencing high demand. Please wait a moment and try again.",
        );
      }

      if (message === "AI_UNAVAILABLE") {
        return fail(
          res,
          503,
          "AI_PROVIDER_UNAVAILABLE",
          "Mystery generation is not configured. Please try again later.",
        );
      }

      if (message === "AI_TIMEOUT") {
        return fail(
          res,
          504,
          "AI_GENERATION_TIMEOUT",
          "Mystery generation took too long. Please retry.",
        );
      }

      return fail(
        res,
        502,
        "AI_PROVIDER_ERROR",
        "The mystery could not be generated and validated. Please retry.",
      );
    }

    if (
      containsPersonalData(JSON.stringify(generated.game)) ||
      containsDisallowedContent(JSON.stringify(generated.game))
    ) {
      return fail(
        res,
        502,
        "AI_PROVIDER_ERROR",
        "Generated content did not pass safety checks. Please retry.",
      );
    }

    const required = evidenceMinimum[parsed.data.length];

    if (generated.game.evidence.length < required) {
      return fail(
        res,
        502,
        "AI_PROVIDER_ERROR",
        "The mystery could not be validated. Please try again.",
      );
    }

    // Save the complete case using a MariaDB transaction.
    const generation = {
      provider: generator.provider,
      model:
        generator.provider === "mock"
          ? "deterministic-mock"
          : env.GEMINI_MODEL!,
      promptVersion: "1",
      generatedAt: new Date(),
      validationAttempts: generated.attempts,
    };

    const caseId = await saveGeneratedCase({
      game: generated.game,
      scenario: parsed.data.scenario,
      tone: parsed.data.tone,
      difficulty: parsed.data.difficulty,
      length: parsed.data.length,
      generation,
    });

    return ok(
      res,
      {
        caseId,
        case: caseDto({
          ...generated.game,
          ...parsed.data,
        }),
      },
      201,
    );
  }),
);

// FETCH A CASE
app.get(
  "/api/v1/cases/:caseId",
  asyncRoute(async (req, res) => {
    const caseId = req.params.caseId!;

    if (!validId(caseId)) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    const stored = await getStoredCaseById(caseId);

    if (!stored) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    return ok(res, {
      caseId: stored.caseId,
      case: caseDto({
        ...stored.game,
        tone: stored.tone,
        difficulty: stored.difficulty,
        length: stored.length,
      }),
    });
  }),
);

// FETCH INDIVIDUAL EVIDENCE
app.get(
  "/api/v1/cases/:caseId/evidence/:evidenceId",
  asyncRoute(async (req, res) => {
    const caseId = req.params.caseId!;

    if (!validId(caseId)) {
      return fail(res, 404, "NOT_FOUND", "Evidence not found.");
    }

    const stored = await getStoredCaseById(caseId);

    const evidence = stored
      ? evidenceDto(stored.game, req.params.evidenceId!)
      : null;

    return evidence
      ? ok(res, evidence)
      : fail(res, 404, "NOT_FOUND", "Evidence not found.");
  }),
);

// FETCH HINTS
app.post(
  "/api/v1/cases/:caseId/hints",
  asyncRoute(async (req, res) => {
    const body = hintSchema.safeParse(req.body);

    if (!body.success) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        "Choose a hint from 1 to 3.",
      );
    }

    const caseId = req.params.caseId!;

    if (!validId(caseId)) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    const stored = await getStoredCaseById(caseId);

    if (!stored) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    return ok(res, {
      level: body.data.level,
      hint: stored.game.hints[body.data.level - 1],
    });
  }),
);

// SUBMIT FINAL ACCUSATION
app.post(
  "/api/v1/cases/:caseId/accusation",
  asyncRoute(async (req, res) => {
    const body = accusationSchema.safeParse(req.body);

    if (!body.success) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        "Choose a suspect from this case.",
      );
    }

    const caseId = req.params.caseId!;

    if (!validId(caseId)) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    const result = await submitFinalAccusation(
      caseId,
      body.data.suspectId,
    );

    if (result.status === "not_found") {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    if (result.status === "already_completed") {
      return fail(
        res,
        409,
        "CASE_ALREADY_COMPLETED",
        "This case already has a final accusation. Open its reveal.",
      );
    }

    if (result.status === "invalid_suspect") {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        "Choose a suspect from this case.",
      );
    }

    const stored = await getStoredCaseById(caseId);

    if (!stored || !stored.accusation) {
      throw new Error("Accusation was saved but could not be retrieved.");
    }

    return ok(
      res,
      revealDto(stored.game, stored.accusation.suspectId),
    );
  }),
);

// REVEAL THE SOLUTION
app.get(
  "/api/v1/cases/:caseId/reveal",
  asyncRoute(async (req, res) => {
    const caseId = req.params.caseId!;

    if (!validId(caseId)) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    const stored = await getStoredCaseById(caseId);

    if (!stored) {
      return fail(res, 404, "NOT_FOUND", "Case not found.");
    }

    if (stored.status !== "completed" || !stored.accusation) {
      return fail(
        res,
        403,
        "CASE_NOT_COMPLETED",
        "Submit a final accusation to see the solution.",
      );
    }

    return ok(
      res,
      revealDto(stored.game, stored.accusation.suspectId),
    );
  }),
);

// UNKNOWN ROUTES
app.use((_req, res) =>
  fail(
    res,
    404,
    "NOT_FOUND",
    "The requested resource was not found.",
  ),
);

// ERROR HANDLING
const errors: ErrorRequestHandler = (
  err,
  _req,
  res,
  _next,
) => {
  if (err?.type === "entity.too.large") {
    return fail(
      res,
      413,
      "REQUEST_TOO_LARGE",
      "Request is too large.",
    );
  }

  if (err?.type === "entity.parse.failed") {
    return fail(
      res,
      400,
      "VALIDATION_ERROR",
      "Request body must contain valid JSON.",
    );
  }

  console.error(
    JSON.stringify({
      requestId: res.locals.requestId,
      error: err?.name ?? "Error",
    }),
  );

  return fail(
    res,
    500,
    "INTERNAL_SERVER_ERROR",
    "Something went wrong. Please try again.",
  );
};

app.use(errors);
