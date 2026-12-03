import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrandMark } from '../shared/BrandMark.js';
import '../shared/placeholder.css';

function Placeholder() {
  return (
    <main className="placeholder">
      <BrandMark className="brand-mark" />
      <h1>User guide</h1>
    </main>
  );
}

const root = document.getElementById('root');

if (root === null) {
  throw new Error('Missing #root element');
}

createRoot(root).render(
  <StrictMode>
    <Placeholder />
  </StrictMode>,
);
