import React from 'react';
import CtaFooterSection from '@/components/CtaFooterSection';
import FaqSection from '@/components/FaqSection';
import HeaderNav from '@/components/HeaderNav';
import HeroSection from '@/components/HeroSection';
import HowItWorksSection from '@/components/HowItWorksSection';
import MoreFeaturesSection from '@/components/MoreFeaturesSection';
import ProofStatsSection from '@/components/ProofStatsSection';
import SafetySection from '@/components/SafetySection';
import StorySection from '@/components/StorySection';

export default function LandingPage() {
  return (
    <div id="top" className="relative min-h-screen">
      <div className="gh-grain" aria-hidden="true" />
      <HeaderNav />
      <main>
        <HeroSection />
        <ProofStatsSection />
        <StorySection />
        <MoreFeaturesSection />
        <HowItWorksSection />
        <SafetySection />
        <FaqSection />
        <CtaFooterSection />
      </main>
    </div>
  );
}
