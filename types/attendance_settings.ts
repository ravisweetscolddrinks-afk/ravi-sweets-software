export interface AttendanceScanSettings {
  enableLocationValidation: boolean;
  enableProfilePicValidation: boolean;
  workplaceName?: string;
  workplaceLatitude?: number;
  workplaceLongitude?: number;
  allowedRadiusMeters: number; // e.g. 200m
  faceSimilarityThreshold: number; // e.g. 65%
  updatedAt?: any;
}

export const defaultAttendanceScanSettings: AttendanceScanSettings = {
  enableLocationValidation: false,
  enableProfilePicValidation: false,
  workplaceName: "Ravi Sweets Chirala Main Store",
  workplaceLatitude: 15.8281, // Chirala coordinates
  workplaceLongitude: 80.3524,
  allowedRadiusMeters: 300,
  faceSimilarityThreshold: 65,
};
