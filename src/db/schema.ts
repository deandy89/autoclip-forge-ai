import { relations, sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ============================================================================
// Enums
// ============================================================================

export const projectStatusEnum = pgEnum("project_status", [
  "queued",
  "transcribing",
  "analyzing",
  "rendering",
  "completed",
  "failed",
]);

export const captionStyleEnum = pgEnum("caption_style", [
  "hormozi_green",
  "clean_white",
  "minimal_box",
]);

export const clipStatusEnum = pgEnum("clip_status", [
  "pending",
  "rendering",
  "ready",
]);

export const creditTransactionTypeEnum = pgEnum("credit_transaction_type", [
  "purchase",
  "usage",
  "bonus",
]);

// ============================================================================
// Shared Types
// ============================================================================

/**
 * Word-level transcript timestamp stored in source-video seconds.
 */
export interface TranscriptWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptChunkCheckpoint {
  chunkIndex: number;
  startOffsetSeconds: number;
  durationSeconds: number;
  words: TranscriptWord[];
}

export interface ViralSegmentCheckpoint {
  title: string;
  startTime: number;
  endTime: number;
  viralScore: number;
  reason: string;
}

export interface ProjectPipelineCheckpoint {
  durationSeconds?: number;
  hasAudio?: boolean;
  totalChunks?: number;
  completedChunks?: TranscriptChunkCheckpoint[];
  transcriptWords?: TranscriptWord[];
  viralSegments?: ViralSegmentCheckpoint[];
  updatedAt: string;
}

export type ProjectStatus = (typeof projectStatusEnum.enumValues)[number];
export type CaptionStyle = (typeof captionStyleEnum.enumValues)[number];
export type ClipStatus = (typeof clipStatusEnum.enumValues)[number];
export type CreditTransactionType =
  (typeof creditTransactionTypeEnum.enumValues)[number];

// ============================================================================
// Tables
// ============================================================================

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  clerkId: text("clerk_id").unique(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  creditMinutes: integer("credit_minutes").notNull().default(30),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    sourceVideoKey: text("source_video_key").notNull(),
    sourceUrl: text("source_url"),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    status: projectStatusEnum("status").notNull().default("queued"),
    progress: integer("progress").notNull().default(0),
    errorMessage: text("error_message"),
    pipelineCheckpoint: jsonb("pipeline_checkpoint")
      .$type<ProjectPipelineCheckpoint | null>()
      .default(null),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("projects_user_id_idx").on(table.userId),
    index("projects_status_idx").on(table.status),
  ]
);

export const clips = pgTable(
  "clips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    viralScore: integer("viral_score").notNull(),
    viralReason: text("viral_reason").notNull(),
    startTime: doublePrecision("start_time").notNull(),
    endTime: doublePrecision("end_time").notNull(),
    transcriptWords: jsonb("transcript_words")
      .$type<TranscriptWord[]>()
      .notNull()
      .default([]),
    captionStyle: captionStyleEnum("caption_style")
      .notNull()
      .default("hormozi_green"),
    renderedVideoKey: text("rendered_video_key"),
    status: clipStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("clips_project_id_idx").on(table.projectId),
    check(
      "clips_viral_score_range",
      sql`${table.viralScore} >= 1 AND ${table.viralScore} <= 100`
    ),
    check("clips_time_range_valid", sql`${table.endTime} > ${table.startTime}`),
  ]
);

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amountMinutes: integer("amount_minutes").notNull(),
    type: creditTransactionTypeEnum("type").notNull(),
    referenceId: text("reference_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("credit_transactions_user_id_idx").on(table.userId),
    index("credit_transactions_reference_id_idx").on(table.referenceId),
    uniqueIndex("credit_transactions_user_type_ref_uidx").on(
      table.userId,
      table.type,
      table.referenceId
    ),
  ]
);

// ============================================================================
// Relations
// ============================================================================

export const usersRelations = relations(users, ({ many }) => ({
  projects: many(projects),
  creditTransactions: many(creditTransactions),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  user: one(users, {
    fields: [projects.userId],
    references: [users.id],
  }),
  clips: many(clips),
}));

export const clipsRelations = relations(clips, ({ one }) => ({
  project: one(projects, {
    fields: [clips.projectId],
    references: [projects.id],
  }),
}));

export const creditTransactionsRelations = relations(
  creditTransactions,
  ({ one }) => ({
    user: one(users, {
      fields: [creditTransactions.userId],
      references: [users.id],
    }),
  })
);

// ============================================================================
// Inferred Model Types
// ============================================================================

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;

export type Clip = typeof clips.$inferSelect;
export type NewClip = typeof clips.$inferInsert;

export type CreditTransaction = typeof creditTransactions.$inferSelect;
export type NewCreditTransaction = typeof creditTransactions.$inferInsert;
