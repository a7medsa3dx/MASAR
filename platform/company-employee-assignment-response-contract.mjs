export const companyAssignmentResponseValues=Object.freeze(["accepted","refused","no_answer","needs_time","wrong_number"]);
export function isCompanyAssignmentResult(value){return companyAssignmentResponseValues.includes(value);}
