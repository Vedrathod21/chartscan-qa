/**
 * CHARTSCAN QA — Optional AI Document Intelligence Layer (Phase 6)
 * Uses @google/genai Interactions API (model: 'gemini-helium') strictly server-side.
 *
 * Guardrails:
 * - Zero fabricated outputs: if GEMINI_API_KEY is missing or the upstream call fails, returns a real error.
 * - `store: false` on every call so clinical/uploaded text is not retained server-side.
 * - Prompt versioning and structured JSON schema validation included.
 * - Outputs are explicitly advisory and require human verification; never overwrite original records.
 */

import { GoogleGenAI } from '@google/genai';

export const AI_PROMPT_VERSION = 'chartscan-clinical-assist-v1.0';
export const AI_MODEL_ID = 'gemini-helium';

export interface AIAnalysisResult {
  model: string;
  prompt_version: string;
  generated_at: string;
  advisory_only: true;
  suggested_document_type: string;
  confidence_label: 'high' | 'medium' | 'low';
  summary: string;
  missing_information: string[];
  ocr_correction_suggestions: string[];
  extracted_entities: {
    mrn: string | null;
    service_date: string | null;
    provider: string | null;
    department: string | null;
    facility: string | null;
  };
  safety_note: string;
}

export interface AIUsageStats {
  total_calls: number;
  successful_calls: number;
  failed_calls: number;
  last_call_at: string | null;
  model: string;
  prompt_version: string;
  configured: boolean;
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    suggested_document_type: {
      type: 'string',
      description: 'Clinical document type label (e.g. PROGRESS_NOTE, DISCHARGE_SUMMARY, LAB_RESULT, UNKNOWN).',
    },
    confidence_label: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
    },
    summary: {
      type: 'string',
      description: 'Concise factual summary strictly grounded in the provided text. Never invent clinical facts.',
    },
    missing_information: {
      type: 'array',
      items: { type: 'string' },
      description: 'Recommended indexing or clinical header fields missing from the text.',
    },
    ocr_correction_suggestions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Likely OCR artifacts or typo corrections clearly marked as suggestions.',
    },
    extracted_entities: {
      type: 'object',
      properties: {
        mrn: { type: ['string', 'null'] },
        service_date: { type: ['string', 'null'] },
        provider: { type: ['string', 'null'] },
        department: { type: ['string', 'null'] },
        facility: { type: ['string', 'null'] },
      },
      required: ['mrn', 'service_date', 'provider', 'department', 'facility'],
    },
    safety_note: {
      type: 'string',
      description: 'Reminder that human HIM verification is required before updating the official chart.',
    },
  },
  required: [
    'suggested_document_type',
    'confidence_label',
    'summary',
    'missing_information',
    'ocr_correction_suggestions',
    'extracted_entities',
    'safety_note',
  ],
};

let usageStats = {
  total_calls: 0,
  successful_calls: 0,
  failed_calls: 0,
  last_call_at: null as string | null,
};

export function isAIConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function getAIUsageStats(): AIUsageStats {
  return {
    ...usageStats,
    model: AI_MODEL_ID,
    prompt_version: AI_PROMPT_VERSION,
    configured: isAIConfigured(),
  };
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('AI assistance requires GEMINI_API_KEY configured in server environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function validateAIAnalysisPayload(raw: unknown): AIAnalysisResult {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Model returned non-object JSON payload.');
  }
  const obj = raw as Record<string, unknown>;
  const entitiesRaw =
    obj.extracted_entities && typeof obj.extracted_entities === 'object'
      ? (obj.extracted_entities as Record<string, unknown>)
      : {};
  const conf =
    obj.confidence_label === 'high' || obj.confidence_label === 'medium' || obj.confidence_label === 'low'
      ? obj.confidence_label
      : 'low';
  const asNullableStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const asStringArr = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];

  return {
    model: AI_MODEL_ID,
    prompt_version: AI_PROMPT_VERSION,
    generated_at: new Date().toISOString(),
    advisory_only: true,
    suggested_document_type:
      typeof obj.suggested_document_type === 'string' ? obj.suggested_document_type.trim() : 'UNKNOWN',
    confidence_label: conf,
    summary: typeof obj.summary === 'string' ? obj.summary.trim() : '',
    missing_information: asStringArr(obj.missing_information),
    ocr_correction_suggestions: asStringArr(obj.ocr_correction_suggestions),
    extracted_entities: {
      mrn: asNullableStr(entitiesRaw.mrn),
      service_date: asNullableStr(entitiesRaw.service_date),
      provider: asNullableStr(entitiesRaw.provider),
      department: asNullableStr(entitiesRaw.department),
      facility: asNullableStr(entitiesRaw.facility),
    },
    safety_note:
      typeof obj.safety_note === 'string' && obj.safety_note.trim()
        ? obj.safety_note.trim()
        : 'AI-assisted output only. Verify against the original scanned image before indexing.',
  };
}

export async function analyzeDocumentWithAI(opts: {
  sourceFile: string;
  text: string;
}): Promise<AIAnalysisResult> {
  const ai = getClient();
  const trimmed = opts.text.trim();
  if (!trimmed) {
    throw new Error('Cannot run AI analysis on empty text.');
  }

  usageStats.total_calls += 1;
  usageStats.last_call_at = new Date().toISOString();

  try {
    const interaction = await ai.interactions.create({
      model: AI_MODEL_ID,
      store: false,
      system_instruction:
        'You are a clinical document indexing assistant for Health Information Management (HIM) review. ' +
        'Analyze ONLY the provided OCR text. Never invent diagnoses, medications, dates, MRNs, or clinical facts. ' +
        'If a field is absent or ambiguous, return null and list it in missing_information. ' +
        'Do not make clinical treatment decisions.',
      input: `Source file: ${opts.sourceFile}\n\nOCR TEXT:\n${trimmed.slice(0, 16000)}`,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RESPONSE_SCHEMA,
      },
    });

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      throw new Error('AI model returned an empty response.');
    }

    const parsed = JSON.parse(jsonText) as unknown;
    const validated = validateAIAnalysisPayload(parsed);
    usageStats.successful_calls += 1;
    return validated;
  } catch (err) {
    usageStats.failed_calls += 1;
    throw err;
  }
}
