/**
 * Built-in demonstration batch from original chartscan.cli._demo_items()
 */

import type { DocumentInput } from './models';

export const DEMO_ITEMS: DocumentInput[] = [
  {
    file: 'progress_note_good.txt',
    text:
      'PROGRESS NOTE\n' +
      'MRN: MRN-4829103\n' +
      'Date: 03/15/2024\n' +
      'Patient is stable. Vitals within normal limits. ' +
      'Continue current plan of care. SOAP note documented.',
    metrics: {
      sharpness: 72.0,
      contrast: 48.0,
      brightness: 55.0,
      skew_degrees: 0.8,
      page_coverage: 0.88,
    },
    ocr_confidence: 88.0,
  },
  {
    file: 'discharge_summary_good.txt',
    text:
      'DISCHARGE SUMMARY\n' +
      'Medical Record Number: 7721045\n' +
      'Service Date: 2024-04-02\n' +
      'Hospital course: Patient admitted for pneumonia. ' +
      'Treated with antibiotics. Ready for discharge home.',
    metrics: {
      sharpness: 65.0,
      contrast: 42.0,
      brightness: 50.0,
      skew_degrees: 1.2,
      page_coverage: 0.9,
    },
    ocr_confidence: 82.0,
  },
  {
    file: 'blurry_scan_fail.txt',
    text: 'pr0gress n0te  ##@@  unreadable  ???  ',
    metrics: {
      sharpness: 18.0,
      contrast: 12.0,
      brightness: 15.0,
      skew_degrees: 8.5,
      page_coverage: 0.4,
    },
    ocr_confidence: 28.0,
  },
  {
    file: 'operative_report_good.txt',
    text:
      'OPERATIVE REPORT\n' +
      'Patient ID: PT-99102\n' +
      'Date: 01/22/2024\n' +
      'Procedure: Laparoscopic cholecystectomy. ' +
      'No complications. Specimens sent to pathology.',
    metrics: {
      sharpness: 80.0,
      contrast: 55.0,
      brightness: 58.0,
      skew_degrees: 0.3,
      page_coverage: 0.92,
    },
    ocr_confidence: 91.0,
  },
  {
    file: 'unknown_no_mrn.txt',
    text:
      'This is a scanned page with clinical narrative but no clear ' +
      'document header and no patient identifier visible on the page.',
    metrics: {
      sharpness: 60.0,
      contrast: 40.0,
      brightness: 52.0,
      skew_degrees: 1.0,
      page_coverage: 0.8,
    },
    ocr_confidence: 70.0,
  },
];
