'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ContactModal from '@/components/ContactModal';

const Enquiry = createContext<((subject?: string) => void) | null>(null);

// Both Work entry points share the same draft, status and pending request.
export function ProjectEnquiry({ children }: { children: ReactNode }) {
  // Keep the form mounted after its first use, including during a pending request.
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  return (
    <Enquiry.Provider value={(suggestion = '') => { setSubject(suggestion); setMounted(true); setOpen(true); }}>
      {children}
      {mounted && createPortal(
        <div className="work-enquiry">
          <ContactModal suggestedSubject={subject} isOpen={open} onClose={() => setOpen(false)} />
        </div>, document.body
      )}
    </Enquiry.Provider>
  );
}

export default function StartProject({ secondary = false, nav = false, subject }: { subject?: string; secondary?: boolean; nav?: boolean }) {
  const open = useContext(Enquiry);
  // Static HTML cannot see the visitor's filter. Wait until the page has
  // hydrated before using a case or discipline in the email fallback.
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const emailSubject = ready && subject ? subject : 'New project enquiry';

  return (
    <a className={nav ? undefined : secondary ? 'cta cta-secondary' : 'cta'} aria-haspopup={open ? 'dialog' : undefined}
      href={'mailto:hello@handtomouse.org?subject=' + encodeURIComponent(emailSubject)}
      onClick={event => {
        if (!open || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        open(subject);
      }}>
      {nav ? 'Contact' : <><span>Start a project</span><span className="hand-pixel" aria-hidden="true" /></>}
    </a>
  );
}
