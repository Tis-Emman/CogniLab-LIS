/**
 * CogniLab - Laboratory Information System of Precisa Medical Laboratory: configuration
 * Contains all static configurations for the CogniLab application
 */

// Test sections and tests live in config/testCatalog.ts (single source of truth).
// Test prices are managed in Admin → Test Prices.

/**
 * Predefined specializations for requesting doctors, each mapped to the lab
 * sections whose tests that specialty most often orders. Used by the
 * Admin → Doctors form; "sections" is shown as a hint only.
 */
export const DOCTOR_SPECIALIZATIONS: { name: string; sections: string[] }[] = [
  { name: 'General Practice',          sections: ['HEMATOLOGY', 'CLINICAL MICROSCOPY', 'CLINICAL CHEMISTRY'] },
  { name: 'Family Medicine',           sections: ['HEMATOLOGY', 'CLINICAL MICROSCOPY', 'CLINICAL CHEMISTRY'] },
  { name: 'Internal Medicine',         sections: ['HEMATOLOGY', 'CLINICAL CHEMISTRY', 'CLINICAL MICROSCOPY', 'IMMUNOLOGY/SEROLOGY'] },
  { name: 'Pediatrics',                sections: ['HEMATOLOGY', 'CLINICAL MICROSCOPY', 'MICROBIOLOGY', 'IMMUNOLOGY/SEROLOGY'] },
  { name: 'Obstetrics & Gynecology',   sections: ['HEMATOLOGY', 'BLOOD BANK', 'CLINICAL MICROSCOPY', 'IMMUNOLOGY/SEROLOGY', 'HISTOPATHOLOGY'] },
  { name: 'General Surgery',           sections: ['HEMATOLOGY', 'BLOOD BANK', 'CLINICAL CHEMISTRY', 'HISTOPATHOLOGY'] },
  { name: 'Emergency Medicine',        sections: ['HEMATOLOGY', 'BLOOD BANK', 'CLINICAL CHEMISTRY'] },
  { name: 'Occupational Medicine',     sections: ['HEMATOLOGY', 'CLINICAL MICROSCOPY', 'IMMUNOLOGY/SEROLOGY'] },
  { name: 'Cardiology',                sections: ['CLINICAL CHEMISTRY', 'HEMATOLOGY'] },
  { name: 'Endocrinology',             sections: ['CLINICAL CHEMISTRY', 'IMMUNOLOGY/SEROLOGY'] },
  { name: 'Nephrology',                sections: ['CLINICAL CHEMISTRY', 'CLINICAL MICROSCOPY', 'HEMATOLOGY'] },
  { name: 'Gastroenterology',          sections: ['CLINICAL CHEMISTRY', 'CLINICAL MICROSCOPY', 'IMMUNOLOGY/SEROLOGY', 'HISTOPATHOLOGY'] },
  { name: 'Pulmonology',               sections: ['MICROBIOLOGY', 'HEMATOLOGY', 'CLINICAL CHEMISTRY'] },
  { name: 'Infectious Disease',        sections: ['MICROBIOLOGY', 'IMMUNOLOGY/SEROLOGY', 'HEMATOLOGY'] },
  { name: 'Hematology',                sections: ['HEMATOLOGY', 'BLOOD BANK'] },
  { name: 'Oncology',                  sections: ['HEMATOLOGY', 'CLINICAL CHEMISTRY', 'HISTOPATHOLOGY'] },
  { name: 'Rheumatology',              sections: ['IMMUNOLOGY/SEROLOGY', 'CLINICAL CHEMISTRY', 'HEMATOLOGY'] },
  { name: 'Urology',                   sections: ['CLINICAL MICROSCOPY', 'MICROBIOLOGY', 'CLINICAL CHEMISTRY', 'HISTOPATHOLOGY'] },
  { name: 'Dermatology',               sections: ['HISTOPATHOLOGY', 'MICROBIOLOGY', 'IMMUNOLOGY/SEROLOGY'] },
  { name: 'Pathology',                 sections: ['HISTOPATHOLOGY', 'HEMATOLOGY', 'CLINICAL CHEMISTRY', 'MICROBIOLOGY'] },
];

/**
 * Where the laboratory is: Baliwag City, Bulacan. New patients and doctors start
 * with this town and province; any Philippine address can be chosen (PSA PSGC
 * list in public/psgc, see lib/address.ts).
 * "Baliwag" is the official spelling since the city conversion (RA 11929, 2022);
 * older sources spell it "Baliuag".
 */
/** The laboratory that uses CogniLab (shown in headers, reports and the login page). */
export const LAB_NAME = 'Precisa Medical Laboratory';

export const SERVICE_AREA = {
  city: 'Baliwag City',
  province: 'Bulacan',
} as const;

/**
 * Departments follow the role (also enforced in the database, migration 016):
 * administrators are always "Administration"; MedTechs and Senior MedTechs work
 * in one of the lab departments ("General Laboratory" = rotates across sections).
 */
export const ADMIN_DEPARTMENT = 'Administration';
export const LAB_DEPARTMENTS = [
  'General Laboratory',
  'Blood Bank',
  'Hematology',
  'Clinical Microscopy',
  'Clinical Chemistry',
  'Microbiology',
  'Immunology/Serology',
  'Histopathology',
] as const;

/** True when the department is valid for the role (doctors: any specialization). */
export const isValidDepartment = (role: string, department?: string | null): boolean => {
  if (role === 'admin') return department === ADMIN_DEPARTMENT;
  if (role === 'member' || role === 'senior_medtech') {
    return (LAB_DEPARTMENTS as readonly string[]).includes(department || '');
  }
  return true;
};
