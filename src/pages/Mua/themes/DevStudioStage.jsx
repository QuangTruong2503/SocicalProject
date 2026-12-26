import { FiCheckCircle, FiCircle, FiCode, FiGitBranch, FiPlay, FiTerminal, FiUploadCloud } from 'react-icons/fi';
import styles from '../Mua.module.css';

function highlight(line) {
  return line.split(/(\b(?:export|const|function|return|for|of|on|jobs)\b|'.*?'|\d+|\/\/.*|# .*)/g).map((token, i) => {
    if (!(i % 2)) return token;
    const color = /^['/#]/.test(token) ? 'var(--good)' : 'var(--color-primary-text)';
    return <b key={i} style={{ color }}>{token}</b>;
  });
}

export default function DevStudioStage({ state: s, agentsById }) {
  return (
    <div className={styles.dev}>
      <div className={styles.toolbar}>
        <strong><FiCode /> Dev Studio</strong>
        <span><FiGitBranch /> feat/agent-swarm</span>
        <button data-mua-target="dev-btn-run"><FiPlay />Chạy Test</button>
        <button data-mua-target="dev-btn-format">Format</button>
        <button data-mua-target="dev-btn-deploy"><FiUploadCloud />Deploy</button>
      </div>
      <div className={styles.editor}>
        <div className={styles.files}>
          <h3>Explorer</h3>
          {s.files.map((file, i) => (
            <div key={file} data-mua-target={`dev-file-${i}`} data-active={s.activeFileIndex === i}>
              <b>{['TS', '✱', 'TS', 'Y', '✓'][i]}</b>{file}
            </div>
          ))}
        </div>
        <div className={styles.code}>
          <h3>{s.files[s.activeFileIndex]}</h3>
          {s.codeLines.map((line, i) => {
            const agent = Object.values(agentsById).find(a => s.activeLineByAgent[a.id] === i);
            return (
              <div key={i} data-mua-target={`dev-code-${i}`} aria-label={`dòng ${i + 1}`}
                style={{ '--mark': agent?.color }}>
                <span>{i + 1}</span><b>{s.diffLines[i]}</b>
                <code key={line}>{highlight(line)}</code>
              </div>
            );
          })}
        </div>
        <div className={styles.checks}>
          <h3>PR Checks</h3>
          {s.prChecks.map((check, i) => (
            <div key={check.name} data-mua-target={`dev-pr-${i}`}>
              {check.passed ? <FiCheckCircle color="var(--good)" /> : <FiCircle color="var(--color-warning)" />}
              {check.name}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.terminal}>
        <div><FiTerminal /><strong>Terminal</strong><button data-mua-target="dev-term-clear">Xóa log</button></div>
        {s.terminalLogs.slice(-4).map((line, i) => <code key={i}>{line}</code>)}
        <code>$ <b>▍</b></code>
      </div>
    </div>
  );
}
