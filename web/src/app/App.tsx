export function App() {
  return (
    <div className="layout">
      <aside className="sidebar" aria-label="Library">
        <h1 className="brand">Riffbook</h1>
        <p className="placeholder">Your library will appear here.</p>
      </aside>
      <main className="tab-view">
        <p className="placeholder">No tab open.</p>
      </main>
      <footer className="transport" aria-label="Transport">
        <p className="placeholder">Playback controls will appear here.</p>
      </footer>
    </div>
  );
}
