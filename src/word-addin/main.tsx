import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import WordAddinApp from './WordAddinApp';

createRoot(document.getElementById('word-addin-root')!).render(
  <StrictMode>
    <WordAddinApp />
  </StrictMode>
);
