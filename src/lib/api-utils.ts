import { NextResponse } from "next/server";
import { ZodError, z } from "zod";

export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode: number,
    code = "API_ERROR",
    details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class BadRequestError extends ApiError {
  constructor(message = "Invalid request", details?: unknown) {
    super(message, 400, "BAD_REQUEST", details);
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "Authentication required") {
    super(message, 401, "UNAUTHORIZED");
  }
}

export class PaymentRequiredError extends ApiError {
  constructor(message = "Insufficient credit minutes", details?: unknown) {
    super(message, 402, "INSUFFICIENT_CREDITS", details);
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = "You do not have access to this resource") {
    super(message, 403, "FORBIDDEN");
  }
}

export class NotFoundError extends ApiError {
  constructor(message = "Resource not found") {
    super(message, 404, "NOT_FOUND");
  }
}

export class ServiceUnavailableError extends ApiError {
  constructor(message = "Upstream service unavailable", details?: unknown) {
    super(message, 503, "SERVICE_UNAVAILABLE", details);
  }
}

const uuidSchema = z.string().uuid();

/**
 * Validates a route UUID parameter and throws a clean 400 error if malformed.
 */
export function parseUuidParam(value: string, label = "id"): string {
  const result = uuidSchema.safeParse(value);
  if (!result.success) {
    throw new BadRequestError(`Invalid ${label}: expected a valid UUID`);
  }
  return result.data;
}

/**
 * Parses and validates a JSON request body against a Zod schema.
 */
export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new BadRequestError("Malformed JSON request body");
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new BadRequestError("Validation failed", formatZodIssues(parsed.error));
  }

  return parsed.data;
}

function formatZodIssues(error: ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join(".") || "root",
    message: issue.message,
  }));
}

function extractErrorCodes(error: unknown): Set<string> {
  const codes = new Set<string>();
  const queue: unknown[] = [error];
  const visited = new Set<unknown>();

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || visited.has(current)) {
      continue;
    }
    visited.add(current);

    const record = current as {
      code?: unknown;
      cause?: unknown;
      errors?: unknown;
    };

    if (typeof record.code === "string") {
      codes.add(record.code);
    }
    if (record.cause) {
      queue.push(record.cause);
    }
    if (Array.isArray(record.errors)) {
      for (const nested of record.errors) {
        queue.push(nested);
      }
    }
  }

  return codes;
}

/**
 * Converts thrown errors into consistent JSON NextResponse payloads.
 */
export function handleApiError(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
      { status: error.statusCode }
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        details: formatZodIssues(error),
      },
      { status: 400 }
    );
  }

  const codes = extractErrorCodes(error);
  const isCloudRuntime =
    Boolean(process.env.VERCEL) || process.env.NODE_ENV === "production";

  if (
    codes.has("ECONNREFUSED") ||
    codes.has("ECONNRESET") ||
    codes.has("ENOTFOUND") ||
    codes.has("ETIMEDOUT") ||
    codes.has("28P01") ||
    codes.has("28000") ||
    codes.has("DEPTH_ZERO_SELF_SIGNED_CERT") ||
    codes.has("SELF_SIGNED_CERT_IN_CHAIN")
  ) {
    console.error("[ClipForge DB Connection Error]", error);
    return NextResponse.json(
      {
        error: isCloudRuntime
          ? "Cannot connect to PostgreSQL. Verify DATABASE_URL (and SSL settings) in your deployment Environment Variables and ensure schema migrations are applied."
          : "Cannot connect to PostgreSQL. Start Docker Desktop, run 'docker compose up -d', and run 'npm run db:push'.",
        code: "DATABASE_UNAVAILABLE",
      },
      { status: 503 }
    );
  }

  if (codes.has("42P01") || codes.has("42704")) {
    console.error("[ClipForge DB Schema Error]", error);
    return NextResponse.json(
      {
        error:
          "Database tables are not initialized yet. Run 'npm run db:push' to apply the Drizzle schema.",
        code: "DATABASE_NOT_INITIALIZED",
      },
      { status: 503 }
    );
  }

  if (codes.has("3D000")) {
    console.error("[ClipForge DB Missing Error]", error);
    return NextResponse.json(
      {
        error:
          "Target PostgreSQL database does not exist. Start 'docker compose up -d' or create the database in DATABASE_URL.",
        code: "DATABASE_NOT_FOUND",
      },
      { status: 503 }
    );
  }

  console.error("[ClipForge API Error]", error);

  return NextResponse.json(
    {
      error: "Internal server error",
      code: "INTERNAL_SERVER_ERROR",
    },
    { status: 500 }
  );
}
