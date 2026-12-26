import { lazy, Suspense } from 'react';
import { Routes, Route, NavLink, useLocation, Navigate } from 'react-router-dom';
import { HelmetProvider, Helmet } from 'react-helmet-async';
import { ZepLaoRouteIcon, ZepLaoUIIcon } from './components/brand/ZepLaoBrand.jsx';
import BrandMetadata from './components/brand/BrandMetadata.jsx';
import { useTheme } from './hooks/useTheme';
import './styles/auth.css';
const Watermark = lazy(() => import('./pages/Watermark.jsx'));
const WatermarkAuto = lazy(() => import('./pages/WatermarkAuto.jsx'));
const Quotation = lazy(() => import('./pages/Quotation/Quotation.jsx'));
const QuotationList = lazy(() => import('./pages/Quotation/QuotationList.jsx'));
const QuotationKnm = lazy(() => import('./pages/QuotationKnm/QuotationKnm.jsx'));
const QuotationKnmList = lazy(() => import('./pages/QuotationKnm/QuotationKnmList.jsx'));
const ProductLinks = lazy(() => import('./pages/ProductLinks/ProductLinks.jsx'));
const PriceList = lazy(() => import('./pages/PriceList/PriceList.jsx'));
import Footer from './components/Footer.jsx';
import Header from './components/Header.jsx';
import ScrollToTopButton from './components/ScrollToTopButton.jsx';
const MemoryGame = lazy(() => import('./pages/MemoryGame.jsx'));
const AuthPage = lazy(() => import('./pages/AuthPage.jsx'));
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage.jsx'));
const DashboardPage = lazy(() => import('./pages/Dashboard/DashboardPage.jsx'));
import ProtectedRoute from './components/ProtectedRoute.jsx';
import AdminRoute from './components/AdminRoute.jsx';
import ProPlanRoute from './components/ProPlanRoute.jsx';
import PublicRoute from './components/PublicRoute.jsx';
import ToolRedirect from './pages/Tools/ToolRedirect.jsx';
const AdminLayout = lazy(() => import('./pages/Admin/AdminLayout.jsx'));
const AdminDashboardPage = lazy(() => import('./pages/Admin/AdminDashboardPage.jsx'));
const AdminUsersPage = lazy(() => import('./pages/Admin/AdminUsersPage.jsx'));
const AdminQuotationsPage = lazy(() => import('./pages/Admin/AdminQuotationsPage.jsx'));
const AdminUsageRedirect = lazy(() => import('./pages/Admin/AdminUsageRedirect.jsx'));
const AdminUsagePage = lazy(() => import('./pages/Admin/AdminUsagePage.jsx'));
const AdminMemoryCardsPage = lazy(() => import('./pages/Admin/AdminMemoryCardsPage.jsx'));
const AdminAvatarFramesPage = lazy(() => import('./pages/Admin/AdminAvatarFramesPage.jsx'));
const AdminProductLinksPage = lazy(() => import('./pages/Admin/AdminProductLinksPage.jsx'));
const AdminNotificationsPage = lazy(() => import('./pages/Admin/AdminNotificationsPage.jsx'));
const AdminPriceListPage = lazy(() => import('./pages/Admin/AdminPriceListPage.jsx'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage.jsx'));
const FileConvertPage = lazy(() => import('./pages/FileConvert/FileConvertPage.jsx'));
const ToolsPage = lazy(() => import('./pages/Tools/ToolsPage.jsx'));
const ClearVideoPage = lazy(() => import('./pages/Tools/ClearVideoPage.jsx'));
const MuaPage = lazy(() => import('./pages/Mua/MuaPage.jsx'));

function ToolCard({ icon, title, description, link }) {
  return (
    <NavLink to={link} className="home-tool-card">
      <span className="home-tool-icon" aria-hidden="true">{icon}</span>
      <h3>{title}</h3>
      <p>{description}</p>
      <span className="home-tool-action">Mở công cụ <ZepLaoUIIcon name="arrow-right" size={16} /></span>
    </NavLink>
  );
}

function HomePage() {
  const tools = [
    {
      icon: <ZepLaoRouteIcon to="/tools" />,
      title: 'Tools',
      description: 'Watermark, Clear Video, chuyển đổi file và các tiện ích mới.',
      link: '/tools',
    },
    {
      icon: <ZepLaoRouteIcon to="/bao-gia-minh-triet" />,
      title: 'Báo giá Minh Triết',
      description: 'Tạo, lưu và in báo giá A4.',
      link: '/bao-gia-minh-triet',
    },
    {
      icon: <ZepLaoRouteIcon to="/bao-gia-minh-tam" />,
      title: 'Báo giá Minh Tâm',
      description: 'Tạo, lưu, xem trước và xuất PDF A4.',
      link: '/bao-gia-minh-tam',
    },
    {
      icon: <ZepLaoRouteIcon to="/bao-gia-knm" />,
      title: 'Báo giá KNM',
      description: 'Xem trước báo giá và xuất PDF.',
      link: '/bao-gia-knm',
    },
    {
      icon: <ZepLaoRouteIcon to="/link-anh-san-pham" />,
      title: 'Link ảnh sản phẩm',
      description: 'Tìm và sao chép link theo mã sản phẩm.',
      link: '/link-anh-san-pham',
    },
    {
      icon: <ZepLaoRouteIcon to="/bang-gia" />,
      title: 'Bảng giá',
      description: 'Tra giá theo model, tên hoặc hãng.',
      link: '/bang-gia',
    },
  ];

  return (
    <>
      <Helmet>
        <title>Trang chủ — ZepLao Tools Suite</title>
        <meta name="description" content="Mở nhanh công cụ tạo báo giá, tìm link ảnh sản phẩm, thêm watermark và chuyển đổi file PDF tại ZepLao Tools Suite." />
      </Helmet>

      <div className="home-page-wrapper">
        <section className="home-intro" aria-labelledby="home-title">
          <div>
            <span className="home-eyebrow">Bộ công cụ làm việc</span>
            <h1 id="home-title">Bạn muốn làm gì hôm nay?</h1>
            <p>Chọn đúng công cụ và bắt đầu công việc trong vài giây.</p>
          </div>
          <NavLink to="/bao-gia-minh-triet/tao-moi" className="home-primary-action">
            Tạo báo giá mới <ZepLaoUIIcon name="arrow-right" size={18} />
          </NavLink>
        </section>

        <section className="home-tools-section" aria-labelledby="home-tools-title">
          <div className="home-section-heading">
            <h2 id="home-tools-title">Công cụ chính</h2>
            <span>{tools.length} công cụ</span>
          </div>
          <div className="home-tools-grid">
            {tools.map((tool) => (
              <ToolCard key={tool.link} {...tool} />
            ))}
          </div>
        </section>

        <section className="home-more-section" aria-labelledby="home-more-title">
          <div className="home-section-heading">
            <h2 id="home-more-title">Khác</h2>
          </div>
          <div className="home-more-links">
            <NavLink to="/memory-game"><ZepLaoRouteIcon to="/memory-game" size={48} /> Memory Game <ZepLaoUIIcon name="arrow-right" size={16} /></NavLink>
            <NavLink to="/dashboard/overview"><ZepLaoRouteIcon to="/dashboard/profile" size={48} /> Hồ sơ của tôi <ZepLaoUIIcon name="arrow-right" size={16} /></NavLink>
          </div>
        </section>
      </div>
    </>
  );
}

function NotFoundPage() {
  return (
    <>
      <Helmet>
        <title>404 - Trang Không Tồn Tại</title>
      </Helmet>

      <div className="error-page-wrapper">
        <div className="error-content">
          <div className="error-code">404</div>
          <h1 className="error-title">Trang Không Tồn Tại</h1>
          <p className="error-description">
            Rất tiếc, trang bạn đang tìm kiếm không được tìm thấy. Có thể nó đã bị xóa hoặc URL không chính xác.
          </p>

          <NavLink to="/" className="error-button">
            ← Quay về Trang Chủ
          </NavLink>

          <div className="error-visual">
            <div className="error-blob"></div>
          </div>
        </div>
      </div>
    </>
  );
}

const protectedRouteConfigs = [
  {
    path: '/dashboard',
    element: <DashboardPage />,
    title: 'Dashboard cần đăng nhập để tiếp tục.',
    description: 'Trang dashboard chứa thông tin phiên, hồ sơ cá nhân và dữ liệu tải lên nên chỉ mở cho người dùng đã xác thực.',
    details: [
      'Quản lý hồ sơ và avatar',
      'Xem ảnh đã tải lên gần đây',
      'Theo dõi trạng thái phiên đăng nhập',
    ],
    loginLabel: 'Đăng nhập để vào dashboard',
  },
  {
    path: '/dashboard/:section',
    element: <DashboardPage />,
    title: 'Dashboard cần đăng nhập để tiếp tục.',
    description: 'Trang dashboard chứa thông tin phiên, hồ sơ cá nhân và dữ liệu tải lên nên chỉ mở cho người dùng đã xác thực.',
    details: [
      'Quản lý hồ sơ và avatar',
      'Đổi mật khẩu và bảo mật tài khoản',
      'Xem ảnh đã tải lên gần đây',
    ],
    loginLabel: 'Đăng nhập để vào dashboard',
  },
  {
    path: '/tools/watermark',
    element: <Watermark />,
    title: 'Watermark Tool cần đăng nhập để lưu trạng thái làm việc.',
    description: 'Trang này có thể xử lý dữ liệu người dùng và cần phiên đăng nhập để đồng bộ thao tác an toàn hơn.',
    details: [
      'Bảo toàn lịch sử thao tác',
      'Đồng bộ dữ liệu cá nhân',
      'Giữ phiên làm việc ổn định',
    ],
    loginLabel: 'Đăng nhập để mở Watermark',
  },
  {
    path: '/tools/watermark/auto',
    element: (
      <ProPlanRoute
        title="Watermark tự động dành cho gói Pro trở lên."
        description="Trang này chỉ mở cho quản trị viên và tài khoản gói Pro hoặc Enterprise. Bạn vẫn dùng được trang Watermark thông thường."
        backTo="/tools/watermark"
        backLabel="Quay lại Watermark"
      >
        <WatermarkAuto />
      </ProPlanRoute>
    ),
    title: 'Watermark tự động cần đăng nhập.',
    description: 'Dành cho quản trị viên và tài khoản gói Pro trở lên: đặt tên ảnh bằng AI và lưu kết quả vào thư mục trên máy bạn.',
    details: [
      'Chèn logo cho cả thư mục sản phẩm',
      'Đặt tên ảnh bằng AI theo tên thư mục',
      'Lưu thẳng vào thư mục Named',
    ],
    loginLabel: 'Đăng nhập để mở Watermark tự động',
  },
  {
    path: '/memory-game',
    element: <MemoryGame />,
    title: 'Đăng nhập để chơi Ghép thẻ trí nhớ.',
    description: 'Kỷ lục và ván đang chơi được lưu riêng cho tài khoản trên thiết bị. Khi kết nối được, tiến trình được đồng bộ và bạn có thể tham gia thử thách xếp hạng hằng ngày.',
    details: [
      'Chọn chủ đề và độ khó',
      'Lưu kỷ lục, lịch sử và tiếp tục ván chơi',
      'Thử thách hằng ngày và bảng xếp hạng',
    ],
    loginLabel: 'Đăng nhập để chơi tiếp',
  },
];

export default function App() {
  const location = useLocation();
  const { theme } = useTheme();
  const isHomePage = location.pathname === '/';
  const isAuthPage = location.pathname.startsWith('/auth');

  return (
    <HelmetProvider>
      <BrandMetadata />
      <div className={`app-container theme-${theme}`} data-theme={theme}>
        {!isAuthPage && <Header />}

        <main className={`app-main ${isHomePage ? 'home-page' : 'content-page'} ${isAuthPage ? 'auth-page-shell' : ''}`}>
          <Suspense fallback={<div role="status" style={{ padding: '48px 24px', textAlign: 'center' }}>Đang tải công cụ…</div>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/tools" element={<ToolsPage />} />
            <Route path="/tools/clear-video" element={<ClearVideoPage />} />
            <Route path="/tools/mua" element={<MuaPage />} />
            <Route path="/mua" element={<ToolRedirect to="/tools/mua" />} />
            <Route path="/watermark" element={<ToolRedirect to="/tools/watermark" />} />
            <Route path="/watermark/auto" element={<ToolRedirect to="/tools/watermark/auto" />} />
            <Route path="/tools/chuyen-doi-file" element={<FileConvertPage />} />
            <Route path="/chuyen-doi-file" element={<ToolRedirect to="/tools/chuyen-doi-file" />} />
            <Route path="/notifications" element={<ProtectedRoute title="Đăng nhập để xem thông báo"><NotificationsPage /></ProtectedRoute>} />
            <Route path="/watermark/dashboard" element={<AdminUsageRedirect />} />
            <Route path="/quotation" element={<Navigate to="/bao-gia-minh-triet/tao-moi" replace />} />
            <Route path="/bao-gia-knm" element={<ProtectedRoute title="Báo giá KNM cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Tạo báo giá máy móc, thiết bị công nghiệp', 'Xem trước realtime, xuất PDF và in ngay']} loginLabel="Đăng nhập để tạo báo giá KNM"><QuotationKnm /></ProtectedRoute>} />
            <Route path="/bao-gia-knm/quan-ly" element={<ProtectedRoute title="Quản lý báo giá KNM cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Lưu và chỉnh sửa báo giá KNM']} loginLabel="Đăng nhập để quản lý báo giá KNM"><QuotationKnmList /></ProtectedRoute>} />
            <Route path="/bao-gia-knm/:id/chinh-sua" element={<ProtectedRoute title="Chỉnh sửa báo giá KNM cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Chỉnh sửa báo giá KNM đã lưu']} loginLabel="Đăng nhập để chỉnh sửa"><QuotationKnm /></ProtectedRoute>} />
            <Route path="/link-anh-san-pham" element={<ProtectedRoute title="Link ảnh sản phẩm cần đăng nhập." description="Khu vực dành cho nhân viên được quản trị viên cấp quyền." details={['Copy nhanh link ảnh sản phẩm', 'Đánh dấu sản phẩm đã làm', 'Xem hoạt động của cả nhóm theo thời gian thực']} loginLabel="Đăng nhập để mở trang"><ProductLinks /></ProtectedRoute>} />
            <Route path="/bang-gia" element={<ProtectedRoute title="Bảng giá cần đăng nhập." description="Khu vực dành cho tài khoản đang hoạt động." details={['Tra giá theo model, tên hoặc hãng', 'Chép nhanh giá và dòng sản phẩm']} loginLabel="Đăng nhập để xem bảng giá"><PriceList /></ProtectedRoute>} />
            <Route path="/admin" element={<AdminRoute><AdminLayout /></AdminRoute>}>
              <Route index element={<AdminDashboardPage />} />
              <Route path="users" element={<AdminUsersPage />} />
              <Route path="quotations" element={<AdminQuotationsPage />} />
              <Route path="watermark" element={<AdminUsageRedirect />} />
              <Route path="usage" element={<AdminUsagePage />} />
              <Route path="memory-cards" element={<AdminMemoryCardsPage />} />
              <Route path="avatar-frames" element={<AdminAvatarFramesPage />} />
              <Route path="product-links" element={<AdminProductLinksPage />} />
              <Route path="notifications" element={<AdminNotificationsPage />} />
              <Route path="bang-gia" element={<AdminPriceListPage />} />
            </Route>
            <Route path="/bao-gia-minh-triet" element={<ProtectedRoute title="Quản lý báo giá cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Lưu và chỉnh sửa báo giá', 'Xuất Excel, PDF và in A4']} loginLabel="Đăng nhập để tạo báo giá"><QuotationList /></ProtectedRoute>} />
            <Route path="/bao-gia-minh-triet/tao-moi" element={<ProtectedRoute title="Tạo báo giá cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Tạo báo giá theo mẫu công ty']} loginLabel="Đăng nhập để tạo báo giá"><Quotation /></ProtectedRoute>} />
            <Route path="/bao-gia-minh-triet/:id/chinh-sua" element={<ProtectedRoute title="Chỉnh sửa báo giá cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Chỉnh sửa báo giá đã lưu']} loginLabel="Đăng nhập để chỉnh sửa"><Quotation /></ProtectedRoute>} />
            <Route path="/bao-gia-minh-tam" element={<ProtectedRoute title="Quản lý báo giá Minh Tâm cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Lưu và chỉnh sửa báo giá Minh Tâm', 'Xuất PDF và in A4']} loginLabel="Đăng nhập để quản lý báo giá"><QuotationList companyCode="minh_tam" /></ProtectedRoute>} />
            <Route path="/bao-gia-minh-tam/tao-moi" element={<ProtectedRoute title="Tạo báo giá Minh Tâm cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Tạo báo giá theo mẫu Minh Tâm']} loginLabel="Đăng nhập để tạo báo giá"><Quotation companyCode="minh_tam" /></ProtectedRoute>} />
            <Route path="/bao-gia-minh-tam/:id/chinh-sua" element={<ProtectedRoute title="Chỉnh sửa báo giá Minh Tâm cần đăng nhập." description="Khu vực dành cho nhân viên và quản trị viên." details={['Chỉnh sửa báo giá Minh Tâm đã lưu']} loginLabel="Đăng nhập để chỉnh sửa"><Quotation companyCode="minh_tam" /></ProtectedRoute>} />
            <Route
              path="/auth"
              element={(
                <PublicRoute>
                  <AuthPage />
                </PublicRoute>
              )}
            />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            {protectedRouteConfigs.map((route) => (
              <Route
                key={route.path}
                path={route.path}
                element={(
                  <ProtectedRoute
                    title={route.title}
                    description={route.description}
                    details={route.details}
                    loginLabel={route.loginLabel}
                  >
                    {route.element}
                  </ProtectedRoute>
                )}
              />
            ))}
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </Suspense>
        </main>

        {!isAuthPage && <Footer />}
        {!isAuthPage && <ScrollToTopButton />}
      </div>
    </HelmetProvider>
  );
}
