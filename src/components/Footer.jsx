import React from 'react';
import { ShieldCheck, Globe, Smartphone, Laptop } from 'lucide-react';

export default function Footer({ onSelectTool }) {
  return (
    <footer className="site-footer-wrap">
      <section className="promo-section">
        <div className="promo-inner">
          <div className="promo-text">
            <h2>Work your way</h2>
            <p>
              Process PDFs, CAD drawings, and Word documents directly in your browser with zero
              server uploads. Fast, private, and 100% free.
            </p>
            <div className="promo-badges">
              <div className="promo-pill"><Laptop size={16} /> Web & Desktop Ready</div>
              <div className="promo-pill"><Smartphone size={16} /> Mobile Friendly</div>
              <div className="promo-pill"><ShieldCheck size={16} /> 100% Client-Side Privacy</div>
            </div>
          </div>
          <div className="trust-card">
            <h3>The PDF software trusted by millions</h3>
            <p>
              Your files never leave your device — every merge, split, compression, and CAD
              conversion happens locally in your browser.
            </p>
            <div className="trust-logos">
              <span>ISO/IEC 27001</span>
              <span>PDF Association</span>
              <span>256-bit Local</span>
            </div>
          </div>
        </div>
      </section>

      <div className="footer-main">
        <div className="footer-grid">
          <div className="footer-col">
            <h4>PRODUCT</h4>
            <button type="button" onClick={() => onSelectTool('merge')}>Merge PDF</button>
            <button type="button" onClick={() => onSelectTool('split')}>Split PDF</button>
            <button type="button" onClick={() => onSelectTool('compress')}>Compress PDF</button>
            <button type="button" onClick={() => onSelectTool('pdf-to-word')}>PDF to Word</button>
          </div>
          <div className="footer-col">
            <h4>CAD & CONVERTERS</h4>
            <button type="button" onClick={() => onSelectTool('cad-to-pdf')}>CAD to PDF</button>
            <button type="button" onClick={() => onSelectTool('cad-to-word')}>CAD to Word</button>
            <button type="button" onClick={() => onSelectTool('pdf-to-jpg')}>PDF to JPG</button>
            <button type="button" onClick={() => onSelectTool('jpg-to-pdf')}>JPG to PDF</button>
          </div>
          <div className="footer-col">
            <h4>EDIT & ORGANIZE</h4>
            <button type="button" onClick={() => onSelectTool('organize')}>Organize PDF</button>
            <button type="button" onClick={() => onSelectTool('rotate')}>Rotate PDF</button>
            <button type="button" onClick={() => onSelectTool('watermark')}>Watermark</button>
            <button type="button" onClick={() => onSelectTool('sign')}>Sign PDF</button>
          </div>
          <div className="footer-col">
            <h4>SECURITY</h4>
            <button type="button" onClick={() => onSelectTool('protect')}>Protect PDF</button>
            <button type="button" onClick={() => onSelectTool('unlock')}>Unlock PDF</button>
            <button type="button" onClick={() => onSelectTool('repair')}>Repair PDF</button>
            <button type="button" onClick={() => onSelectTool('page-numbers')}>Page Numbers</button>
          </div>
        </div>

        <div className="footer-bottom">
          <div className="footer-lang">
            <Globe size={16} /> English
          </div>
          <div className="footer-copy">
            © {new Date().getFullYear()} PDFMint — Fast, private PDF & CAD tools in your browser.
          </div>
        </div>
      </div>
    </footer>
  );
}
