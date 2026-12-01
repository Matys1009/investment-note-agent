import { routes } from '../routes';
import React from 'react';
import { ArrowRight } from 'lucide-react';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';

export function LandingPage() {
  return (
    <main className="landing-page">
      <header className="landing-eyebrow">投资笔记 POC</header>

      <section className="landing-center">
        <img className="landing-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
        <h1 className="landing-title">
          <span>投资助手</span>
          <span>笔记</span>
        </h1>
        <p className="landing-desc">
          记录投资想法
          <br />
          沉淀个人知识库
        </p>
      </section>

      <a className="enter-button" href={routes.notes} aria-label="进入笔记管理">
        <span>进入</span>
        <ArrowRight size={18} strokeWidth={2.5} />
      </a>
    </main>
  );
}
