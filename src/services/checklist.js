export const documents = [
  { kind: 'resume', label: 'Employee résumé', max: 1, requirement: 'required' },
  { kind: 'aadhaar', label: 'Aadhaar card', max: 1, requirement: 'required' },
  { kind: 'pan', label: 'PAN card', max: 1, requirement: 'required' },
  { kind: 'driving_licence', label: 'Driving licence', max: 1 },
  { kind: 'bank_proof', label: 'Bank proof', max: 1, requirement: 'required' },
  { kind: 'education', label: 'Education certificates', max: 5, requirement: 'required' },
  { kind: 'experience_letter', label: 'Previous employment experience letter', max: 1, requirement: 'previous_employment' },
  { kind: 'salary_slip', label: 'Previous employment salary slips', max: 24, requirement: 'previous_employment' },
  { kind: 'pf', label: 'PF details', max: 1, requirement: 'pf_applicable' },
  { kind: 'esic', label: 'ESIC details', max: 1, requirement: 'esic_applicable' },
  { kind: 'offer_letter', label: 'Offer letter', max: 1, employeeVisible: true },
  { kind: 'appointment_letter', label: 'Appointment letter', max: 1, employeeVisible: true },
  { kind: 'annexure', label: 'Annexures', max: 24, employeeVisible: true },
  { kind: 'confirmation_letter', label: 'Confirmation letter', max: 1, employeeVisible: true },
];

export const personalFiles = [
  { kind: 'photo', label: 'Photo', max: 1, imagesOnly: true },
  { kind: 'signature', label: 'Employee signature', max: 1, imagesOnly: true },
];

export const candidateFiles = [
  { kind: 'candidate_resume', label: 'Candidate résumé', route: 'resume', max: 1, uploadType: 'candidate' },
  { kind: 'candidate_photo', label: 'Candidate photo', route: 'photo', max: 1, uploadType: 'image', imagesOnly: true },
  { kind: 'candidate_document', label: 'Supporting documents', route: 'documents', max: 65535, uploadType: 'onboarding' },
];

export function checklistFor(employee, files, definitions = documents) {
  return definitions.map(definition => {
    const attached = files.filter(file => file.kind === definition.kind);
    return {
      ...definition,
      required: definition.requirement === 'required' || Boolean(employee[definition.requirement]),
      files: attached,
      status: attached.length > 0 ? 'Uploaded' : 'Pending',
    };
  });
}

export const visibleToEmployee = documents.filter(document => document.employeeVisible).map(document => document.kind);
