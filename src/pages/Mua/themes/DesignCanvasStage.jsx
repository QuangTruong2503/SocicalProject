import { FiAlignLeft, FiDownload, FiHash, FiLayers, FiMessageCircle, FiMousePointer, FiType } from 'react-icons/fi';
import { DESIGN_TOOLS, SWATCHES } from '../../../utils/muaEngine.js';
import styles from '../Mua.module.css';

const tools = [FiMousePointer, FiHash, FiType, FiMessageCircle];
const content = ['✳', 'Studio', 'Ý tưởng mới', 'Thiết kế cùng nhau', 'Bắt đầu →', '✳'];

export default function DesignCanvasStage({ state: s, agentsById }) {
  return (
    <div className={styles.design}>
      <div className={styles.toolbar}>
        {DESIGN_TOOLS.map((name, i) => {
          const Icon = tools[i];
          return (
            <button key={name} title={name} aria-label={name} data-mua-target={`design-tool-${i}`} data-active={s.activeToolIndex === i}>
              <Icon /><span>{name}</span>
            </button>
          );
        })}
        <button data-mua-target="design-btn-align"><FiAlignLeft /> Căn lề</button>
        <button data-mua-target="design-btn-export"><FiDownload /> Xuất PNG</button>
      </div>
      {s.exportCount > 0 && <span key={s.exportCount} className={styles.notice}>Đã mô phỏng xuất PNG · #{s.exportCount}</span>}
      <div className={styles.designBody}>
        <div className={styles.layers}>
          <h3><FiLayers /> Layers</h3>
          {s.layers.map((layer, i) => <div key={layer} data-mua-target={`design-layer-${i}`}>{layer}</div>)}
        </div>
        <div className={styles.canvas}>
          <div className={styles.artboard}>
            {s.shapes.map((shape, i) => {
              const agent = Object.values(agentsById).find(a => s.activeShapeByAgent[a.id] === i);
              return (
                <div key={i} data-mua-target={`design-shape-${i}`} data-shape={i} aria-label={s.layers[i]}
                  style={{ left: `${shape.x}%`, top: `${shape.y}%`, width: `${shape.width}%`, '--ink': shape.color, '--mark': agent?.color }}>
                  {content[i]}{agent && <small>{agent.role}</small>}
                </div>
              );
            })}
            {s.comments.map(c => (
              <span key={c.text} className={styles.pin} style={{ top: `${c.y}%`, left: `${c.x}%` }}>
                <FiMessageCircle />{c.text}
              </span>
            ))}
          </div>
        </div>
        <div className={styles.inspector}>
          <h3>Inspector</h3>
          <div>{SWATCHES.map((color, i) => (
            <button key={color} aria-label={color} data-mua-target={`design-swatch-${i}`} style={{ background: color }}
              data-selected={s.selectedSwatchIndex === i} />
          ))}</div>
          <code>{SWATCHES[s.selectedSwatchIndex]}</code>
        </div>
      </div>
    </div>
  );
}
