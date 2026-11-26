export function overlappingLeaves(records, request) {
  return records.filter(record => record.from_date <= request.to_date && record.to_date >= request.from_date);
}

export function canLinkMedicalLeave(record, request, type) {
  return record.from_date <= request.from_date && record.to_date >= request.to_date
    && Boolean(record.approved_management) && Boolean(record.approved_hr)
    && record.leave_type === type;
}
