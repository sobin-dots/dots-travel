export const PIPELINE_STAGE_IDS = [
  'new_inquiry',
  'quote_prep',
  'quote_sent',
  'negotiation',
  'confirmed',
  'lost',
] as const;

export type PipelineStage = typeof PIPELINE_STAGE_IDS[number];

export function getPipelineStage(stage: string | null | undefined): PipelineStage {
  return PIPELINE_STAGE_IDS.find((id) => id === stage) ?? 'new_inquiry';
}
