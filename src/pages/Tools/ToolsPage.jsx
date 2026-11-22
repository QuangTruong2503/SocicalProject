import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { FiFileText, FiFolder, FiImage, FiSearch, FiShield, FiUploadCloud, FiVideo, FiX } from 'react-icons/fi';
import { TOOL_CATALOG, filterTools } from './toolCatalog.js';
import styles from './Tools.module.css';
import { ZepLaoToolIcon, ZepLaoUIIcon } from '../../components/brand/ZepLaoBrand.jsx';

const TOOL_ICONS = { image: FiImage, video: FiVideo, file: FiFileText, upload: FiUploadCloud };

export default function ToolsPage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const searchRef = useRef(null);
  const categories = [...new Set(TOOL_CATALOG.map((tool) => tool.category))];
  const tools = filterTools(TOOL_CATALOG, query, category);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className={styles.page}>
      <Helmet>
        <title>Tools - ZepLao Tools Suite</title>
        <meta name="description" content="Bộ sưu tập công cụ tiện ích của ZepLao: Watermark, Clear Video, Chuyển đổi file và Upload Ảnh Haravan." />
      </Helmet>

      <header className={styles.compactHeader}>
        <div className={styles.compactHeaderTitle}>
          <span className={styles.eyebrow}>ZEPLAO / TOOLBOX</span>
          <div className={styles.titleRow}>
            <h1>Tools</h1>
            <span className={styles.countPill}>{String(TOOL_CATALOG.length).padStart(2, '0')}</span>
          </div>
          <p>Chọn công cụ bạn cần và bắt đầu ngay.</p>
        </div>

        <div className={styles.search}>
          <ZepLaoUIIcon name="search" size={16} />
          <input
            ref={searchRef}
            type="search"
            aria-label="Tìm công cụ"
            placeholder="Tìm công cụ…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd title="Ctrl+K hoặc ⌘K">⌘K</kbd>
        </div>
      </header>

      <section aria-label="Danh sách công cụ">
        <div className={styles.filters} role="group" aria-label="Danh mục công cụ">
          <button
            className={category === 'all' ? styles.filterActive : ''}
            type="button"
            aria-pressed={category === 'all'}
            onClick={() => setCategory('all')}
          >
            Tất cả <span>{TOOL_CATALOG.length}</span>
          </button>
          {categories.map((item) => (
            <button
              key={item}
              className={category === item ? styles.filterActive : ''}
              type="button"
              aria-pressed={category === item}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>

        <p className={styles.srOnly} role="status">{tools.length} công cụ được tìm thấy</p>

        {tools.length ? (
          <div className={styles.toolGrid}>
            {tools.map((tool) => {
              const Icon = TOOL_ICONS[tool.icon] || FiFolder;
              return (
                <Link key={tool.id} to={tool.path} className={styles.toolCard} aria-label={`Mở ${tool.name}`}>
                  <div className={styles.compactCardHead}>
                    <span className={styles.compactIconBox} aria-hidden="true">
                      {tool.brandIcon ? <ZepLaoToolIcon name={tool.brandIcon} size={22} /> : <Icon size={20} />}
                    </span>
                    <div className={styles.compactCardMeta}>
                      <h3>{tool.name}</h3>
                      <span>{tool.category}</span>
                    </div>
                    <span className={styles.compactArrow} aria-hidden="true">
                      <ZepLaoUIIcon name="arrow-right" size={16} />
                    </span>
                  </div>

                  <p className={styles.compactDesc}>{tool.description}</p>

                  <div className={styles.compactFooter}>
                    <div className={styles.cardTags}>
                      {tool.local && <span>Xử lý trên máy</span>}
                      {tool.requiresAuth && <span>Cần đăng nhập</span>}
                    </div>
                    <span className={styles.statusBadge}><span /> Sẵn sàng</span>
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <div className={styles.noResults}>
            <FiSearch aria-hidden="true" />
            <h3>Chưa tìm thấy công cụ</h3>
            <p>Thử tên công cụ hoặc từ khóa khác.</p>
            <button
              type="button"
              className={styles.button}
              onClick={() => { setQuery(''); setCategory('all'); searchRef.current?.focus(); }}
            >
              <FiX aria-hidden="true" /> Xóa bộ lọc
            </button>
          </div>
        )}
      </section>

      <div className={styles.privacyNote}>
        <FiShield aria-hidden="true" />
        <p><strong>Tệp của bạn, trên máy của bạn.</strong> Các công cụ cục bộ đọc và xử lý tệp trực tiếp trên thiết bị của bạn.</p>
      </div>
    </div>
  );
}
