export type Book = 'Bank' | 'Cash';
export type EntryType = 'INWARD' | 'OUTWARD';
export type InstrumentType = 'Cheque' | 'NEFT';
export type Stream = 'Street Collection' | 'Special Book Collection';
export type Currency = 'INR' | 'USD' | 'EUR';
export type BookGroupMode = 'type_book_resp' | 'type_resp';
export type ViewKey = 'dashboard' | 'bankbook' | 'cashbook' | 'cheques' | 'projection' | 'hub' | 'import-export';
/** The five sheet tabs that the app syncs. */
export type SyncTab = 'bank' | 'cash' | 'cheques' | 'street' | 'special';

export interface Entry {
  id: string;
  date: string;
  book: Book;
  type: EntryType;
  particular: string;
  category: string;
  reference: string;
  amount: number;
}

export interface LedgerRow extends Entry {
  balance: number;
}

export interface Cheque {
  id: string;
  type: InstrumentType;
  issuedDate: string;
  chequeNumber: string;
  payee: string;
  purpose: string;
  amount: number;
  clearedDate: string;
  status: 'Cleared' | 'Pending';
}

/** A cheque or NEFT row as shown in the tracker. Rows from BankBook are read-only there. */
export interface Instrument extends Cheque {
  source: 'sheet' | 'bankbook';
}

export interface BookCollection {
  id: string;
  stream: Stream;
  bookLabel: string;
  date: string;
  responsible: string;
  amount: number;
  remarks: string;
  streetNames: string;
}

export interface TabItems {
  bank: Entry;
  cash: Entry;
  cheques: Cheque;
  street: BookCollection;
  special: BookCollection;
}
export type SyncItem = Entry | Cheque | BookCollection;
export type SyncBase = Partial<Record<SyncTab, string[]>>;

/** What a device has not saved yet: whole records it added, and the sync keys of those it deleted. */
export interface Unsaved {
  entries: Entry[];
  cheques: Cheque[];
  bookCollections: BookCollection[];
  deleted: SyncBase;
}

/** A save whose answer has not arrived. `before` and `after` are the sync base without and with it. */
export interface PendingSave { id: string; sheetId: string; before: SyncBase; after: SyncBase }

/** Everything saved in localStorage. Older app versions read the same object, so add fields but never rename or remove one. */
export interface AppState {
  activeView: ViewKey;
  currency: Currency;
  openingBank: number;
  openingCash: number;
  sheetId: string;
  oauthClientId: string;
  lastRefreshed: string;
  hasDirtyLocalChanges: boolean;
  hasDirtyBookCollections: boolean;
  includeBankNeft: boolean;
  bookGroupMode: BookGroupMode;
  customCategories: string[];
  entries: Entry[];
  cheques: Cheque[];
  bookCollections: BookCollection[];
  syncBase?: SyncBase;
  /** Kept until Google confirms the save, also if the app is closed first. See sync/engine.ts. */
  pendingSave?: PendingSave;
  /** Date of the sheet's Opening Balance row, which says what year the books are for. */
  booksStart?: string;
  /** What the user last typed in the bank reconciliation. Kept on this device only. */
  bankCheck?: { date: string; balance: number | null };
  /** Unsaved records for the next year, held while a closed year's other changes are saved. See sync/yearSwitch.ts. */
  heldForNextYear?: Unsaved;
}

/** Where a collection tab keeps each column (0-based; -1 when absent). */
export interface CollectionLayout {
  startRow: number;
  numCols: number;
  colBook: number;
  colDate: number;
  colResp: number;
  colAmt: number;
  colRemarks: number;
  colStreet: number;
}

/** What the last read taught us about how the tabs are laid out. Rows are 1-based sheet rows. */
export interface SheetLayout {
  bankDataStartRow: number;
  cashDataStartRow: number;
  /** Cash Book keeps its category in column G, after Balance. */
  cashHeaderRow: number;
  cashHasCategoryHeader: boolean;
  chequeDataStartRow: number;
  chequeHasSNo: boolean;
  street: CollectionLayout;
  special: CollectionLayout;
}

export type SheetRows = string[][];
