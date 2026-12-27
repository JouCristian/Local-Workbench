import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const API_GUIDE_MARKDOWN = `### 什么是 API？

可以把 **API（应用程序接口）** 想象成一座「连接桥梁」，而 **API Key（访问密钥）** 就是你专属的「通行钥匙」。

平时你在网页或 App 里和 DeepSeek 聊天，是通过官方界面对话；把自己的 API Key 填进 Local Workbench 后，本应用就能用这把钥匙直接连通 DeepSeek 的能力，帮你整理日程、拆解任务、生成复盘总结，无需反复复制粘贴。

> 按实际对话用量计费，日常规划与总结的消耗非常低，通常几元钱就能用很长时间。

### 如何在 DeepSeek 官网获取并配置？

1. 点击下方按钮前往 **DeepSeek 开放平台**，使用手机号或微信登录账号。
2. 在左侧菜单进入 **「API keys」**，点击 **「创建 API key」**，输入便于辨认的名称（例如 \`Local Workbench\`）。
3. 创建成功后，**立即复制**以 \`sk-\` 开头的完整密钥（出于安全限制，离开页面后将无法再次查看完整内容）。
4. 若是新账号，请在官网 **「充值」** 页面先充入少量余额（如 5~10 元即可体验很久）。
5. 回到本页面，将复制的密钥粘贴到上方的 **「访问密钥」** 输入框，点击 **「测试并启用」** 即可完成配置。

### 开源安全与隐私声明

- **开源透明，绝不窃取**：Local Workbench 为开源软件，代码公开可查，**坚决不会收集、上传、记录或窃取**你的任何 API Key。
- **仅本机加密保存**：密钥仅加密存储在当前设备的浏览器本地，不会同步至我们的服务器。
- **直连官方接口**：所有对话请求均由本机直接发送至 DeepSeek 官方接口（\`api.deepseek.com\`），不经由第三方中转。
- **完全由你掌控**：你可以随时在本页点击 **「移除密钥」**，或在 DeepSeek 官网一键作废该密钥。`;

export default function ApiGuideMarkdown() {
  return (
    <article className="me-api-guide-md">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{API_GUIDE_MARKDOWN}</ReactMarkdown>
    </article>
  );
}
