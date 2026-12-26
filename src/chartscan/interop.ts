/**
 * CHARTSCAN QA — Integration Readiness & FHIR R4 Mapping
 * Generates a standards-aligned FHIR R4 DocumentReference representation from an indexed record.
 * NOTE: Does NOT transmit data to an external EHR; hospital gateway credentials are required for live sync.
 */

import type { IndexRecord } from './models';

const LOINC_MAP: Record<string, { code: string; display: string }> = {
  PROGRESS_NOTE: { code: '11506-3', display: 'Progress note' },
  H_AND_P: { code: '34117-2', display: 'History and physical note' },
  DISCHARGE_SUMMARY: { code: '18842-5', display: 'Discharge summary' },
  OPERATIVE_REPORT: { code: '11504-8', display: 'Surgical operation note' },
  CONSULT: { code: '11488-4', display: 'Consultation note' },
  LAB_RESULT: { code: '11502-2', display: 'Laboratory report' },
  RADIOLOGY: { code: '18748-4', display: 'Diagnostic imaging study' },
  MEDICATION_LIST: { code: '52471-0', display: 'Medications' },
  CONSENT: { code: '59284-0', display: 'Patient consent' },
  ORDER: { code: '28636-9', display: 'Orders' },
  NURSING_NOTE: { code: '34746-8', display: 'Nurse note' },
  ED_NOTE: { code: '34111-5', display: 'Emergency department note' },
  PATHOLOGY_REPORT: { code: '11526-1', display: 'Pathology study' },
};

export function toFhirDocumentReference(record: IndexRecord) {
  const loinc = LOINC_MAP[record.document_type] ?? {
    code: '34133-9',
    display: record.document_type,
  };

  return {
    resourceType: 'DocumentReference',
    id: record.record_id,
    status: 'current',
    docStatus: record.quality_status === 'PASS' ? 'final' : 'preliminary',
    type: {
      coding: [
        {
          system: 'http://loinc.org',
          code: loinc.code,
          display: loinc.display,
        },
      ],
      text: record.document_type,
    },
    subject: record.patient_id
      ? {
          identifier: {
            system: 'urn:cloud-dynasty:chartscan:mrn',
            value: record.patient_id,
          },
        }
      : undefined,
    date: record.document_date || record.indexed_at,
    identifier: record.barcode
      ? [
          {
            system: 'urn:cloud-dynasty:chartscan:barcode',
            value: record.barcode,
          },
        ]
      : [],
    description: record.source_file,
    content: [
      {
        attachment: {
          contentType: 'text/plain',
          title: record.source_file,
          hash: record.content_hash,
        },
      },
    ],
    extension: [
      {
        url: 'urn:cloud-dynasty:chartscan:classification-confidence',
        valueDecimal: record.classification_confidence,
      },
      {
        url: 'urn:cloud-dynasty:chartscan:ocr-confidence',
        valueDecimal: record.ocr_confidence,
      },
    ],
  };
}

export function getIntegrationCapabilities() {
  return [
    {
      id: 'fhir_r4_export',
      name: 'FHIR R4 DocumentReference Export',
      status: 'available',
      detail: 'Generates standards-aligned JSON mapping for indexed records (LOINC-coded).',
    },
    {
      id: 'csv_phi_redaction',
      name: 'CSV / JSON Batch & Audit Export',
      status: 'available',
      detail: 'Supports optional PHI masking on MRN, patient name, and DOB.',
    },
    {
      id: 'hl7_v2_listener',
      name: 'HL7 v2 ADT/MDM Connector',
      status: 'requires_configuration',
      detail: 'Requires hospital interface engine endpoint and credentials.',
    },
    {
      id: 'ocr_cv_worker',
      name: 'External OCR & Computer Vision Worker (Tesseract / OpenCV)',
      status: 'requires_configuration',
      detail: 'Optional sidecar service for binary PDF/TIFF/image metric extraction.',
    },
    {
      id: 'postgresql_storage',
      name: 'PostgreSQL / Cloud SQL Durable Storage',
      status: 'requires_configuration',
      detail: 'Workspace currently uses local JSON/JSONL storage; provision database for multi-user durability.',
    },
  ];
}
