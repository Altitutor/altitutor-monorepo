'use client';

import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import * as Sentry from '@sentry/nextjs';
import { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { useSupabaseClient } from '@/shared/lib/supabase/client';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { observeTimetableAuth, timetableDiagnosticsEnabled } from '@/lib/sentry/timetable-diagnostic';
import { observeResourceFileAuth, resourceFileDiagnosticsEnabled } from '@/lib/sentry/resource-file-diagnostic';

// Create context
type AuthContextType = {
  session: Session | null;
  isLoading: boolean;
  supabase: ReturnType<typeof useSupabaseClient>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Provider component
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const supabase = useSupabaseClient();
  const queryClient = useQueryClient();
  const { setUser, setLoading } = useAuthStore();
  const diagnosticAuth = useRef<{ account?: string; subscription?: object }>({});

  useEffect(() => {
    Sentry.setUser(
      session?.user
        ? { id: session.user.id, email: session.user.email }
        : null,
    );
  }, [session]);

  useEffect(() => {
    function observeBrowserAuth(present: boolean | undefined, change: Parameters<typeof observeTimetableAuth>[1]) {
      if (timetableDiagnosticsEnabled) observeTimetableAuth(present, change);
      if (resourceFileDiagnosticsEnabled) observeResourceFileAuth(present, change);
    }

    const observation = diagnosticAuth.current;
    const subscriptionIdentity = {};
    let observing = timetableDiagnosticsEnabled || resourceFileDiagnosticsEnabled;
    if (observing) observation.subscription = subscriptionIdentity;
    // Get initial session (already validated by middleware)
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) {
        console.error('Error getting session:', error);
        setSession(null);
        setUser(null);
      } else if (session) {
        setSession(session);
        setUser(session.user);
      } else {
        setSession(null);
        setUser(null);
      }
      setIsLoading(false);
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (observing) {
          let account: string | undefined;
          try {
            if (_event !== 'SIGNED_OUT') account = session?.user?.id || undefined;
          } catch { /* The SDK may expose an unavailable-user proxy. */ }
          const sameAccount = account !== undefined && account === observation.account && _event !== 'PASSWORD_RECOVERY';
          observation.account = account;
          observeBrowserAuth(
            _event === 'SIGNED_OUT' || !session ? false : account ? true : undefined,
            !sameAccount ? 'boundary' : _event === 'TOKEN_REFRESHED' ? 'same_account_refresh' : 'same_account_notice',
          );
        }
        // For SIGNED_OUT events, set user to null immediately
        if (_event === 'SIGNED_OUT') {
          queryClient.removeQueries({ queryKey: ['student'] });
          setSession(null);
          setUser(null);
          setIsLoading(false);
          setLoading(false);
          return;
        }
        
        // For events with a session, use session user directly
        // Only validate if session user is missing (shouldn't happen, but safety check)
        if (session) {
          setSession(session);
          // A pre-restore initial fetch may still return null. Cancel it first;
          // invalidation alone can reuse that request when no data is cached yet.
          void queryClient.cancelQueries({ queryKey: ['student', 'profile'] }).then(() =>
            queryClient.invalidateQueries({ queryKey: ['student', 'profile'] }),
          );
          // Use session.user directly - it's already validated by Supabase
          // Only call getUser() if session.user is missing (edge case)
          if (session.user) {
            setUser(session.user);
          } else {
            // Fallback: only validate if session.user is missing
            supabase.auth.getUser().then(({ data: { user }, error }) => {
              if (error || !user) {
                console.error('User validation failed in auth change:', error);
                setSession(null);
                setUser(null);
              } else {
                setUser(user);
              }
            });
          }
          setIsLoading(false);
          setLoading(false);
        } else {
          setSession(null);
          setUser(null);
          setIsLoading(false);
          setLoading(false);
        }
      }
    );

    // Cleanup subscription on unmount
    return () => {
      subscription.unsubscribe();
      if (!observing) return;
      observing = false;
      // Strict Mode immediately replaces the subscription without ending the browser session.
      queueMicrotask(() => {
        if (observation.subscription !== subscriptionIdentity) return;
        observation.account = undefined;
        observation.subscription = undefined;
        observeBrowserAuth(undefined, 'boundary');
      });
    };
  }, [supabase.auth, setUser, setLoading, queryClient]);

  return (
    <AuthContext.Provider value={{ session, isLoading, supabase }}>
      {children}
    </AuthContext.Provider>
  );
}

// Custom hook for using the context
export function useAuth() {
  const context = useContext(AuthContext);
  
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  
  return context;
}
