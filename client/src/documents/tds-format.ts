/**
 * AragoCor Minerals — technical data sheet format.
 *
 * Spec §5: "The technical data sheet renderer should share its format
 * definition with the website resources library so a sheet published to
 * aragocorminerals.com and one attached to a quote are byte-for-byte the same
 * document."
 *
 * That only works if the format is DATA rather than markup. Everything here is
 * plain, serialisable values — no functions, no JSX — so it can be emitted as
 * JSON (server/src/tds-format.json, via scripts/make-defaults.js) and consumed
 * by the website as readily as by the react-pdf renderer. If the website builds
 * its resources library from the same artifact, the two cannot drift.
 *
 * A note on what is NOT here. This file defines which analytes a sheet reports,
 * in what order, with what units and against which test method — the shape of
 * the claim. It carries no measured values. A technical data sheet is a lab
 * claim (spec §7: "these carry lab claims", technical review before issue), and
 * a plausible-looking number invented here would be indistinguishable from a
 * real one on a customer's desk. Values come from the lab, through the builder,
 * and anything unfilled renders as "Not established" rather than as a figure.
 */

export const TDS_FORMAT_VERSION = 1;

/** One reported property: what it is, the unit it is reported in, how it is measured. */
export interface TdsProperty {
  key: string;
  label: string;
  unit?: string;
  /** The test method the figure is obtained by. Part of the claim, not decoration. */
  method?: string;
}

/**
 * Typical chemical analysis. The analytes a carbonate sheet is expected to
 * report; a grade that does not report one leaves it unfilled.
 */
// Formulae are written with ASCII digits, not Unicode subscripts. The PDF
// base-14 faces encode WinAnsi, which has no U+2080-2089, so "CaCO₃" would
// reach a customer as "CaCO?" — on a sheet whose entire job is naming a
// substance precisely. Plain CaCO3 is also how a plain-text TDS is normally
// written. Revisit if real font files are ever served (spec §9 item 1).
export const TDS_ANALYSIS: TdsProperty[] = [
  { key: 'caco3',    label: 'Calcium carbonate (CaCO3)',   unit: '%', method: 'ASTM C25' },
  { key: 'mgco3',    label: 'Magnesium carbonate (MgCO3)', unit: '%', method: 'ASTM C25' },
  { key: 'sio2',     label: 'Silica (SiO2)',               unit: '%', method: 'XRF' },
  { key: 'al2o3',    label: 'Alumina (Al2O3)',             unit: '%', method: 'XRF' },
  { key: 'fe2o3',    label: 'Iron oxide (Fe2O3)',          unit: '%', method: 'XRF' },
  { key: 'moisture', label: 'Moisture, as shipped',        unit: '%', method: 'ASTM C566' },
  { key: 'loi',      label: 'Loss on ignition',            unit: '%', method: 'ASTM C25' },
];

/** Physical properties. */
export const TDS_PHYSICAL: TdsProperty[] = [
  { key: 'appearance',      label: 'Appearance' },
  { key: 'crystal_form',    label: 'Crystal form' },
  { key: 'bulk_density',    label: 'Bulk density, loose', unit: 'lb/ft³', method: 'ASTM C29' },
  { key: 'specific_gravity', label: 'Specific gravity',   method: 'ASTM C128' },
  { key: 'hardness',        label: 'Hardness',            unit: 'Mohs' },
  { key: 'brightness',      label: 'Brightness',          unit: 'GE', method: 'ASTM E313' },
  { key: 'ph',              label: 'pH, 10% slurry',      method: 'ASTM D1293' },
];

/** Gradation. Sieve sizes are the format; the percentages are the lab's. */
export const TDS_SIEVES: TdsProperty[] = [
  { key: 'plus_16',  label: 'Retained on No. 16 (1.18 mm)',  unit: '%' },
  { key: 'plus_30',  label: 'Retained on No. 30 (600 µm)',   unit: '%' },
  { key: 'plus_50',  label: 'Retained on No. 50 (300 µm)',   unit: '%' },
  { key: 'plus_100', label: 'Retained on No. 100 (150 µm)',  unit: '%' },
  { key: 'plus_200', label: 'Retained on No. 200 (75 µm)',   unit: '%' },
  { key: 'minus_200', label: 'Passing No. 200 (75 µm)',      unit: '%' },
];

/** The sections a sheet is built from, in the order they appear. */
export interface TdsSection {
  key: string;
  heading: string;
  kind: 'identity' | 'properties' | 'sieve' | 'prose' | 'list' | 'compliance';
  /** The property rows this section reports, for the table kinds. */
  rows?: TdsProperty[];
  /** Shown under the heading when the section has no content of its own. */
  note?: string;
}

export const TDS_SECTIONS: TdsSection[] = [
  { key: 'description', heading: 'Description', kind: 'prose' },
  { key: 'analysis',    heading: 'Typical chemical analysis', kind: 'properties', rows: TDS_ANALYSIS,
    note: 'Typical values from routine production testing. Not a specification unless stated in a supply agreement.' },
  { key: 'physical',    heading: 'Physical properties', kind: 'properties', rows: TDS_PHYSICAL },
  { key: 'gradation',   heading: 'Typical gradation', kind: 'sieve', rows: TDS_SIEVES },
  { key: 'applications', heading: 'Applications', kind: 'list' },
  { key: 'handling',    heading: 'Handling and storage', kind: 'prose' },
  { key: 'packaging',   heading: 'Packaging', kind: 'prose' },
  { key: 'compliance',  heading: 'Regulatory and compliance', kind: 'compliance' },
];

/* --------------------------------------------------------------- the sheet */

export interface TdsRevision {
  revision: string;      // "A", "B", "2" — a sheet is revised, not reissued
  date: string;
  supersedes?: string;
  /** Who drafted it — kept with the record, not printed. */
  preparedBy?: string;
  /** What the sheet prints as "Prepared by": a department ("AragoCor Technical"). */
  department?: string;
}

/** A regulatory position. Held separately so an unproven one cannot read as proven. */
export interface TdsCompliance {
  label: string;
  /** granted: held today · pending: applied for · not_applicable · not_established */
  state: 'granted' | 'pending' | 'not_applicable' | 'not_established';
  detail?: string;
}

export interface TdsData {
  formatVersion: number;
  docNumber: string;
  productName: string;
  gradeCode: string;
  origin?: string;
  casNumber?: string;
  chemicalName?: string;
  synonyms?: string;

  description?: string;
  /** key -> reported value, keyed by TdsProperty.key. Absent means not established. */
  analysis?: Record<string, string>;
  physical?: Record<string, string>;
  gradation?: Record<string, string>;
  applications?: string[];
  handling?: string;
  packaging?: string;
  compliance?: TdsCompliance[];

  revision: TdsRevision;
}

/** What a sheet shows where the lab has given no figure. */
export const NOT_ESTABLISHED = 'Not established';

export const COMPLIANCE_LABELS: Record<TdsCompliance['state'], string> = {
  granted: 'Held',
  pending: 'Application filed',
  not_applicable: 'Not applicable',
  not_established: 'Not established',
};

/** The whole format as one serialisable object — this is what the website consumes. */
export const TDS_FORMAT = {
  version: TDS_FORMAT_VERSION,
  sections: TDS_SECTIONS,
  notEstablished: NOT_ESTABLISHED,
  complianceLabels: COMPLIANCE_LABELS,
};

export default TDS_FORMAT;
