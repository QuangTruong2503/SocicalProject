import { FiCheckCircle, FiCircle, FiFilter, FiRefreshCw } from 'react-icons/fi';
import { COLUMNS } from '../../../utils/muaEngine.js';
import styles from '../Mua.module.css';

export default function KanbanOpsStage({ state: s, agentsById }) {
  const metrics = [s.kpi.done, s.kpi.doing, `${s.kpi.sla.toLocaleString('vi-VN')}%`];
  return (
    <div className={styles.kanban}>
      <div className={styles.toolbar}>
        <strong>Kanban & Ops</strong>
        <button data-mua-target="kanban-btn-triage"><FiFilter /> Phân loại nhanh</button>
        <button data-mua-target="kanban-btn-sync"><FiRefreshCw /> Đồng bộ</button>
      </div>
      <div className={styles.metrics}>
        {['Tác vụ xong', 'Đang xử lý', 'SLA hệ thống'].map((name, i) => (
          <div key={name} data-mua-target={`kanban-kpi-${i}`}>
            {name}<strong key={metrics[i]}>{metrics[i]}</strong>
            <div>{s.chartBars.map((_, j) => <i key={j} style={{ height: `${s.chartBars[(j + i * 2) % s.chartBars.length]}%` }} />)}</div>
          </div>
        ))}
      </div>
      <div className={styles.board}>
        {Object.entries(COLUMNS).map(([column, name]) => (
          <div key={column}>
            <h3 data-mua-target={`kanban-col-${column}`}><i />{name}</h3>
            {s.cards.map((card, i) => {
              if (card.column !== column) return null;
              const agent = Object.values(agentsById).find(a => s.activeCardByAgent[a.id] === i);
              return (
                <div key={card.id} className={styles.card} data-mua-target={`kanban-card-${i}`}
                  style={{ '--mark': agent?.color }} aria-label={card.id}>
                  <div><code>{card.id}</code><span data-priority={card.priority}>{card.priority}</span>
                    {card.approved ? <FiCheckCircle color="var(--good)" /> : <FiCircle />}</div>
                  {card.title}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
