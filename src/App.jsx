import React, { useState, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import Navbar from './components/Navbar';
import ToolIcon from './components/ToolIcon';
import ToolWorkspace from './components/ToolWorkspace';
import Footer from './components/Footer';
import { TOOLS, TOOL_MAP, CATEGORIES } from './data/tools';

export default function App() {
  const [activeToolId, setActiveToolId] = useState(null);
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [authModal, setAuthModal] = useState(null); // 'login' | 'signup' | null

  const filteredTools = useMemo(() => {
    return TOOLS.filter((t) => {
      const matchCat = activeCategory === 'all' || t.category === activeCategory;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [activeCategory, searchQuery]);

  const activeTool = activeToolId ? TOOL_MAP[activeToolId] : null;

  return (
    <div className="app-shell">
      <Navbar
        activeToolId={activeToolId}
        onSelectTool={(id) => {
          setActiveToolId(id);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onGoHome={() => {
          setActiveToolId(null);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenAuth={(mode) => setAuthModal(mode)}
      />

      <main className="main-content">
        {activeTool ? (
          <ToolWorkspace tool={activeTool} onBack={() => setActiveToolId(null)} />
        ) : (
          <>
            <section className="hero-section">
              <div className="hero-inner">
                <h1 className="hero-title">
                  Every tool you need to work with PDFs in one place
                </h1>
                <p className="hero-subtitle">
                  Every tool you need to use PDFs, at your fingertips. All are 100% FREE and easy
                  to use! Merge, split, compress, convert PDF & CAD drawings to PDF or Word with
                  just a few clicks.
                </p>

                <div className="hero-controls">
                  <div className="category-pills">
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        className={`cat-pill ${activeCategory === cat.id ? 'active' : ''}`}
                        onClick={() => setActiveCategory(cat.id)}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>

                  <div className="search-box">
                    <Search size={16} />
                    <input
                      type="text"
                      placeholder="Search tools (e.g. CAD, Merge, Word...)"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    {searchQuery && (
                      <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search">
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="tools-section">
              <div className="tools-grid">
                {filteredTools.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    className="tool-card"
                    onClick={() => {
                      setActiveToolId(tool.id);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <div className="tool-card-top">
                      <ToolIcon toolId={tool.id} color={tool.color} bg={tool.bg} size={26} boxSize={50} />
                      {tool.badge && <span className="tool-badge">{tool.badge}</span>}
                    </div>
                    <h3 className="tool-card-title">{tool.title}</h3>
                    <p className="tool-card-desc">{tool.description}</p>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      {!activeTool && (
        <Footer
          onSelectTool={(id) => {
            setActiveToolId(id);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      {authModal && (
        <div className="modal-backdrop" onClick={() => setAuthModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-close" onClick={() => setAuthModal(null)}>
              <X size={20} />
            </button>
            <h2>{authModal === 'login' ? 'Login to your account' : 'Create new account'}</h2>
            <p className="modal-sub">
              All PDF & CAD tools work 100% free without an account. Sign in to save preferences.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAuthModal(null);
              }}
            >
              <input type="email" className="text-input" placeholder="Email address" required />
              <input type="password" className="text-input" placeholder="Password" required />
              <button type="submit" className="btn-process">
                {authModal === 'login' ? 'Log in' : 'Sign up'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
