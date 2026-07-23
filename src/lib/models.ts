/** Booking status lifecycle. */
export type BookingStatus = "confirmed" | "cancelled" | "no_show" | "completed";

/** Guest reservation. */
export interface Booking {
  ref: string;
  userId: number;
  chatId: number;
  guestName?: string;
  phone?: string;
  partySize: number;
  /** YYYY-MM-DD in restaurant timezone. */
  date: string;
  /** HH:MM 24h local restaurant time. */
  time: string;
  tableId: string;
  status: BookingStatus;
  createdAt: number;
  updatedAt: number;
}

/** Physical table inventory. */
export interface Table {
  id: string;
  seats: number;
}

/** Operational settings. */
export interface RestaurantConfig {
  restaurantName: string;
  timezone: string;
  /** Opening hour 0–23 (local). */
  openHour: number;
  /** Closing hour 1–24 (local); last seating starts before this. */
  closeHour: number;
  /** Minutes between slot starts. */
  slotMinutes: number;
  /** How long a party occupies a table (minutes). */
  sittingMinutes: number;
  /** 0=Sun … 6=Sat. */
  operatingDays: number[];
  /** Minimum hours before a seating for new book / reschedule. */
  advanceNoticeHours: number;
  /** Hours before seating to send guest reminder. */
  reminderHours: number;
  maxPartySize: number;
}

export interface OwnerMeta {
  ownerId: number;
  ownerChatId: number;
  claimedAt: number;
}

export interface ReminderJob {
  id: string;
  /** Epoch ms when due. */
  at: number;
  kind: "guest_reminder" | "owner_daily";
  bookingRef?: string;
  chatId: number;
  text: string;
  sent: boolean;
}

export const DEFAULT_CONFIG: RestaurantConfig = {
  restaurantName: "Table Booker",
  timezone: "UTC",
  openHour: 12,
  closeHour: 22,
  slotMinutes: 30,
  sittingMinutes: 120,
  operatingDays: [0, 1, 2, 3, 4, 5, 6],
  advanceNoticeHours: 2,
  reminderHours: 2,
  maxPartySize: 8,
};

export const DEFAULT_TABLES: Table[] = [
  { id: "T1", seats: 2 },
  { id: "T2", seats: 2 },
  { id: "T3", seats: 4 },
  { id: "T4", seats: 6 },
];
