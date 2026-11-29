export interface AdvanceInstallment {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  paymentMethod: "Cash" | "UPI" | "Salary Deduction" | "Bank Transfer";
  note?: string;
  createdAt?: any;
}

export interface EmployeeAdvance {
  id: string;
  employeeId: string; // Firestore employee doc ID
  employeeCode?: string; // e.g. 10023456
  employeeName: string;
  date: string; // YYYY-MM-DD
  amount: number; // Principal advance amount
  reason: string;
  notes?: string;
  status: "Open" | "Paid";
  repaidAmount: number; // sum of installments
  balanceAmount: number; // amount - repaidAmount
  installments: AdvanceInstallment[];
  createdAt?: any;
  updatedAt?: any;
}
