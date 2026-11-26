import { z } from 'zod';

export const NonemptyStringSchema = z.string().min(1).refine((value) => value.trim().length > 0);
export const NonnegativeIntSchema = z.int().nonnegative();
export const PositiveIntSchema = z.int().positive();
export const TimestampSchema = z.iso.datetime({ offset: true });
export const SaveModeSchema = z.enum(['formal', 'sandbox']);
export type SaveMode = z.infer<typeof SaveModeSchema>;
export const SeasonSchema = z.literal([0, 1, 2, 3]);
export const SolarTermSchema = z.int().min(0).max(23);
export const BudgetCharsSchema = z.int().min(8_000).max(32_000);
export const WorldRevisionSchema = NonnegativeIntSchema;

export const ProfileIdSchema = z.enum([
  'narrator', 'intent_gate', 'tiandao_judge', 'npc_companion',
  'season_director', 'workshop_writer', 'workshop_critic',
]);
export type ProfileId = z.infer<typeof ProfileIdSchema>;

export const GenTypeSchema = z.enum(['normal', 'swipe', 'continue', 'after_edit', 'background']);
export type GenType = z.infer<typeof GenTypeSchema>;
