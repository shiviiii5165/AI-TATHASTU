-- B-tree indexes on every foreign-key column that had none (Postgres never adds them itself).
-- Without one, a lookup by the column is a full scan, and deleting the referenced row
-- (user deletion, fact re-extraction, post removal) scans the whole child table to
-- cascade / SET NULL. Found by checking pg_constraint against pg_index on a fresh schema.
-- Idempotent: IF NOT EXISTS throughout.
CREATE INDEX IF NOT EXISTS "skill_evidence_fact_id_idx" ON "skill_evidence" ("fact_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_evidence_skill_id_idx" ON "skill_evidence" ("skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_aliases_skill_id_idx" ON "skill_aliases" ("skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_sessions_user_id_idx" ON "auth_sessions" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "integration_auth_codes_user_id_idx" ON "integration_auth_codes" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_spend_counters_user_id_idx" ON "ai_spend_counters" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_ledger_user_id_idx" ON "ai_usage_ledger" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analytics_events_user_id_idx" ON "analytics_events" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunity_saves_opportunity_id_idx" ON "opportunity_saves" ("opportunity_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunity_interactions_opportunity_id_idx" ON "opportunity_interactions" ("opportunity_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_requester_id_idx" ON "support_tickets" ("requester_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_messages_author_id_idx" ON "support_messages" ("author_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_institution_id_idx" ON "users" ("institution_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_campus_id_idx" ON "users" ("campus_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_degree_id_idx" ON "users" ("degree_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_specialization_id_idx" ON "users" ("specialization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campuses_institution_id_idx" ON "campuses" ("institution_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "institutions_merged_into_idx" ON "institutions" ("merged_into");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "institutions_reviewed_by_idx" ON "institutions" ("reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_messages_sender_id_idx" ON "collab_messages" ("sender_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_messages_hidden_by_idx" ON "collab_messages" ("hidden_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_notifications_post_id_idx" ON "collab_notifications" ("post_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_reports_post_id_idx" ON "collab_reports" ("post_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_reports_resolved_by_idx" ON "collab_reports" ("resolved_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_reads_user_id_idx" ON "collab_reads" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_blocks_blocked_id_idx" ON "collab_blocks" ("blocked_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_applications_decided_by_idx" ON "collab_applications" ("decided_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_members_ended_by_idx" ON "collab_members" ("ended_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_moderation_actions_actor_id_idx" ON "collab_moderation_actions" ("actor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "collab_creator_verifications_verified_by_idx" ON "collab_creator_verifications" ("verified_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_templates_updated_by_idx" ON "email_templates" ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_template_versions_author_id_idx" ON "email_template_versions" ("author_id");
