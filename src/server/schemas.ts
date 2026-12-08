import { z } from 'zod';
import { ValidSupplyCategorySchema } from '../services/ai/llmOrchestrator';

export const ValidOperatorRoleSchema = z.enum([
  'SUPER_ADMIN',
  'EMERGENCY_COORDINATOR',
  'LOGISTICS_MANAGER',
  'VIEWER',
]);

export const CreateOrderSchema = z.object({
  rawPrompt: z.string().trim().min(3, 'Please describe the relief request').max(1200),
  requesterName: z.string().trim().min(1).max(80).optional(),
  targetZoneId: z.string().trim().min(1).max(64).optional(),
  headcount: z.number().int().min(1).max(50000).optional(),
  urgencyOverride: z.enum(['CRITICAL', 'HIGH', 'MODERATE', 'LOW']).optional(),
  executionMode: z.enum(['auto', 'supervised']).optional(),
  idempotencyKey: z.string().trim().min(4).max(80).optional(),
  items: z
    .array(
      z.object({
        category: ValidSupplyCategorySchema,
        quantity: z.number().int().min(1).max(10000),
      })
    )
    .max(5)
    .optional(),
  forceSkipProviders: z
    .array(z.enum(['gemini', 'groq', 'openrouter', 'deterministic']))
    .max(4)
    .optional(),
});

export const DecisionReasonSchema = z.object({
  reason: z.string().trim().min(2).max(300).optional(),
});

export const ChatQuerySchema = z.object({
  question: z.string().trim().min(2, 'Please enter a question').max(800),
  currentPage: z.enum(['intro', 'overview', 'map', 'dispatch', 'stories', 'operations']).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().min(1).max(600),
      })
    )
    .max(6)
    .optional(),
  forceSkipProviders: z
    .array(z.enum(['gemini', 'groq', 'openrouter', 'deterministic']))
    .max(4)
    .optional(),
});

export const InjectScenarioSchema = z.object({
  scenarioId: z.enum([
    'flash_flood_harbor',
    'bridge_collapse_riverbend',
    'cyclone_squall',
    'medical_surge_island',
    'depot_outage_kkd',
    'reset',
  ]),
});

export const TickSchema = z.object({
  minutesStep: z.number().int().min(1).max(60).default(10),
});

export const RotationTestSchema = z.object({
  simulateSkipProviders: z
    .array(z.enum(['gemini', 'groq', 'openrouter']))
    .max(3)
    .default([]),
  samplePrompt: z
    .string()
    .trim()
    .min(5)
    .max(400)
    .default('Need 40 insulin vials and 100L water at Harbor Clinic urgently.'),
});

export const AnchorLocationSchema = z.object({
  lat: z.number().min(-85).max(85),
  lng: z.number().min(-180).max(180),
  regionName: z.string().trim().min(2).max(100),
  mode: z.enum(['default-coastal', 'live-gps', 'searched-city']).default('live-gps'),
});
