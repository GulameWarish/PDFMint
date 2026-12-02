import React from 'react';
import {
  Combine,
  Scissors,
  Minimize2,
  FileImage,
  ImagePlus,
  RotateCw,
  FileMinus,
  FileOutput,
  LayoutGrid,
  Hash,
  Stamp,
  PenTool,
  Lock,
  Unlock,
  Code2,
  Wrench,
  DraftingCompass,
  FileText,
} from 'lucide-react';

const ICON_MAP = {
  merge: Combine,
  split: Scissors,
  compress: Minimize2,
  'pdf-to-jpg': FileImage,
  'jpg-to-pdf': ImagePlus,
  rotate: RotateCw,
  'remove-pages': FileMinus,
  'extract-pages': FileOutput,
  organize: LayoutGrid,
  'page-numbers': Hash,
  watermark: Stamp,
  sign: PenTool,
  protect: Lock,
  unlock: Unlock,
  'html-to-pdf': Code2,
  repair: Wrench,
  'cad-to-pdf': DraftingCompass,
  'cad-to-word': DraftingCompass,
  'cad-to-image': FileImage,
  'edit-pdf': PenTool,
  'pdf-to-word': FileText,
};

export default function ToolIcon({ toolId, color, bg, size = 24, boxSize = 48 }) {
  const Icon = ICON_MAP[toolId] || FileText;
  return (
    <div
      className="tool-icon-box"
      style={{
        width: boxSize,
        height: boxSize,
        backgroundColor: bg || '#FDECEC',
        color: color || '#E5322D',
      }}
    >
      <Icon size={size} strokeWidth={2.1} />
    </div>
  );
}
