import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { BrandMark } from '../shared/BrandMark.js';
import '../shared/placeholder.css';

function Placeholder({ heading }: { heading: string }) {
  return (
    <main className="placeholder">
      <BrandMark className="brand-mark" />
      <h1>{heading}</h1>
    </main>
  );
}

const root = document.getElementById('root');

if (root === null) {
  throw new Error('Missing #root element');
}

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Placeholder heading="Commander Auth" />} />
        <Route path="/login" element={<Placeholder heading="Sign in" />} />
        <Route path="/signup" element={<Placeholder heading="Create your account" />} />
        <Route path="*" element={<Placeholder heading="Page not found" />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
