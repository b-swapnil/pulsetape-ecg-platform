import React from 'react';
// @ts-expect-error missing types
import ReactDOM from 'react-dom/client';
import { EmulatorGUI } from './EmulatorGUI';

ReactDOM.createRoot(document.getElementById('root')!).render(<EmulatorGUI />);
