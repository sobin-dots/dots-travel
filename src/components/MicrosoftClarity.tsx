'use client';

import { useEffect } from 'react';
import Clarity from '@microsoft/clarity';

let clarityInitialized = false;

export function MicrosoftClarity() {
  useEffect(() => {
    if (clarityInitialized) return;

    const projectId = process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID?.trim();
    console.log('Clarity project ID:', projectId);
    if (!projectId) return;

    clarityInitialized = true;
    Clarity.init(projectId);
  }, []);

  return null;
}
