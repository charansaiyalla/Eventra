import type {
  Currency,
  TicketKind,
  TicketSaleState,
  TicketStatus,
  TicketVisibility,
} from '../constants/tickets.js';

/** Organizer view of a ticket type, including inventory. */
export interface TicketType {
  id: string;
  eventId: string;
  name: string;
  description: string | null;
  kind: TicketKind;
  /** Integer paise. */
  price: number;
  currency: Currency;
  capacity: number;
  availableQuantity: number;
  reservedQuantity: number;
  soldQuantity: number;
  salesStartAt: string | null;
  salesEndAt: string | null;
  minPerOrder: number;
  maxPerOrder: number;
  perCustomerLimit: number | null;
  visibility: TicketVisibility;
  status: TicketStatus;
  displayOrder: number;
  saleState: TicketSaleState;
  createdAt: string;
  updatedAt: string;
  version: number;
}

/** What buyers see: no internal counters beyond availability. */
export interface PublicTicketType {
  id: string;
  name: string;
  description: string | null;
  kind: TicketKind;
  price: number;
  currency: Currency;
  availableQuantity: number;
  minPerOrder: number;
  maxPerOrder: number;
  salesStartAt: string | null;
  salesEndAt: string | null;
  saleState: TicketSaleState;
}

export interface TicketTypeInput {
  name: string;
  description?: string | null;
  kind?: TicketKind;
  price: number;
  capacity: number;
  salesStartAt?: string | null;
  salesEndAt?: string | null;
  minPerOrder?: number;
  maxPerOrder?: number;
  perCustomerLimit?: number | null;
  visibility?: TicketVisibility;
}
