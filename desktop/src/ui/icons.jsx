// The app's icon names, drawn with Lucide (SF Symbols may only be used on Apple systems).
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowDown, ArrowDownToLine, ArrowDownWideNarrow, ArrowUp, ArrowUpToLine, Bold, Braces, Calendar, CalendarDays, ChartNoAxesColumn, Check,
  ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, ChevronUp, CirclePlus, CircleCheck, Clock, Code, Copy, CornerUpLeft, CornerUpRight, Download, Ellipsis, Eraser, ExternalLink, FileDown, FilePlus, FileSearch, FileText, Folder,
  FolderOpen, FolderPlus, GalleryVertical, Globe, GripVertical, Hash, HardDrive, Heading1, Heading2, Heading3, Highlighter, History, House, Image, Inbox, Info, Italic, LayoutGrid, Layers, Lightbulb, Link, List, ListChecks, ListCollapse,
  ListIndentDecrease, ListIndentIncrease, ListOrdered, ListTree, Minus, Paintbrush, Palette, PanelLeft, Paperclip, Pencil, Pilcrow, Pin, Plus, Presentation, Printer, Quote, Redo2, RotateCcw, Scissors, Search, Settings, Share, SlidersHorizontal,
  Sparkles, SquareStack, Star, StarOff, Strikethrough, Sun, Table, Tag, TextCursorInput, Trash2, Type, Underline, Undo2, Ungroup, Group, Upload, Waves, X, Grid3x3, Table2, Columns3, LayoutTemplate, ListFilter, Circle, Square, SquareCheck, CircleMinus, Pen, Bot, RefreshCw, SendHorizontal, CircleStop, Package, SeparatorHorizontal, ALargeSmall, Replace, Shuffle, TriangleAlert, CircleQuestionMark, Menu, Keyboard, KeyRound, Bell, Mic, Lock, Wrench, WifiOff, Volume2, PictureInPicture2, Crop, Users,
} from "lucide-preact";

const ICONS = {
  home: House, plus: Plus, close: X, back: ChevronLeft, forward: ChevronRight, down: ArrowDown, up: ArrowUp, chevronDown: ChevronDown, chevronUp: ChevronUp, chevronRight: ChevronRight, updown: ChevronsUpDown,
  search: Search, settings: Settings, share: Share, folder: Folder, folderOpen: FolderOpen, folderPlus: FolderPlus, doc: FileText, docPlus: FilePlus, inbox: Inbox, star: Star, unstar: StarOff, trash: Trash2, tag: Tag, hash: Hash,
  allDocs: LayoutGrid, gallery: LayoutGrid, grid: Grid3x3, listView: List, sort: ArrowDownWideNarrow, more: Ellipsis, today: Sun, calendar: Calendar, calendarDays: CalendarDays, tasks: ListChecks, sidebar: PanelLeft, toc: ListTree,
  pin: Pin,
  drive: HardDrive, info: Info, brush: Paintbrush, type: ALargeSmall, backlink: CornerUpLeft, taskCheck: CircleCheck, paperclip: Paperclip, findDoc: FileSearch, clock: Clock, history: History, restore: RotateCcw, copy: Copy,
  move: CornerUpRight, present: Presentation, download: Download, upload: Upload, print: Printer, markdown: FileDown, globe: Globe, check: Check, pencil: Pencil, palette: Palette, layers: Layers, sliders: SlidersHorizontal, stats: ChartNoAxesColumn,
  heading1: Heading1, heading2: Heading2, heading3: Heading3, bold: Bold, italic: Italic, underline: Underline, strike: Strikethrough, code: Code, braces: Braces, quote: Quote, callout: Lightbulb, text: Pilcrow, caption: Type,
  bullets: List, numbers: ListOrdered, checklist: ListChecks, toggle: ListCollapse, card: SquareStack, image: Image, table: Table, minus: Minus, pagebreak: SeparatorHorizontal, link: Link, highlighter: Highlighter, effects: Sparkles,
  collection: Table2, board: Columns3, template: LayoutTemplate, filter: ListFilter, circle: Circle, square: Square, squareCheck: SquareCheck, minusCircle: CircleMinus, pen: Pen, bot: Bot, sync: RefreshCw, send: SendHorizontal, stop: CircleStop, package: Package,
  indent: ListIndentIncrease, outdent: ListIndentDecrease, top: ArrowUpToLine, bottom: ArrowDownToLine, group: Group, ungroup: Ungroup, undo: Undo2, redo: Redo2, alignLeft: AlignLeft, alignCenter: AlignCenter, alignRight: AlignRight,
  alignJustify: AlignJustify, eraser: Eraser, wave: Waves, tape: Scissors, grip: GripVertical, circlePlus: CirclePlus, external: ExternalLink, cover: GalleryVertical, cursor: TextCursorInput, replace: Replace, shuffle: Shuffle,
  warning: TriangleAlert, help: CircleQuestionMark, menu: Menu, keyboard: Keyboard, key: KeyRound, bell: Bell, mic: Mic, lock: Lock, wrench: Wrench, offline: WifiOff, speaker: Volume2, window: PictureInPicture2, crop: Crop, shared: Users,
};

export function Icon({ name, size = 16, stroke = 1.75, ...rest }) {
  const Shape = ICONS[name] ?? FileText;
  return <Shape size={size} strokeWidth={stroke} aria-hidden="true" {...rest} />;
}
