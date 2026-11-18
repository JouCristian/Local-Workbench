import { ArrowRight, Palette } from 'lucide-react';
import { motion } from 'motion/react';
import { AccountAvatar, localProfileName } from '../components/AccountAvatar';
import { useContentEntrance } from '../components/motion';
import { useStore } from '../state';

export function Profile({
  onAppearance,
  onWelcome,
}: {
  onAppearance: () => void;
  onWelcome: () => void;
}) {
  const { theme } = useStore();
  const entrance = useContentEntrance();
  const themeLabel = theme === 'dark' ? '深色' : theme === 'light' ? '浅色' : '跟随系统';
  return (
    <div className="profile-page settings-page">
      <div className="page-heading">
        <h1>个人资料</h1>
      </div>
      <div className="settings-layout">
        <motion.section
          className="panel settings-section"
          variants={entrance}
          aria-labelledby="profile-identity"
        >
          <h2 id="profile-identity">个人信息</h2>
          <div className="profile-identity">
            <AccountAvatar large />
            <div>
              <strong>{localProfileName}</strong>
              <p>本地模式 · 未登录</p>
            </div>
          </div>
          <p>工作台数据保存在此设备，无需账户即可继续使用。</p>
        </motion.section>
        <motion.section
          className="panel settings-section"
          variants={entrance}
          aria-labelledby="profile-preference"
        >
          <h2 id="profile-preference">偏好</h2>
          <button type="button" className="profile-appearance" onClick={onAppearance}>
            <Palette size={18} aria-hidden="true" />
            <span>
              <strong>外观设置</strong>
              <small>主题、个性化颜色和字体大小</small>
            </span>
            <span className="profile-theme-value">{themeLabel}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </motion.section>
        <motion.div className="profile-welcome" variants={entrance}>
          <button type="button" className="text-button" onClick={onWelcome}>
            查看登录界面 <ArrowRight size={14} aria-hidden="true" />
          </button>
        </motion.div>
      </div>
    </div>
  );
}
