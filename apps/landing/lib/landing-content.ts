export interface OrbitPillItem {
  id: string;
  label: string;
  sub: string;
  icon: 'award' | 'radar' | 'scan' | 'map' | 'shield' | 'calendar' | 'message';
  tone?: 'default' | 'amber';
  posClass: string;
}

export interface StoryChapter {
  index: string;
  title: string;
  description: string;
  tag: string;
  tagIcon: 'award' | 'radar' | 'scan' | 'map';
}

export interface GradientUtilityCard {
  id: string;
  title: string;
  description: string;
  badge?: string;
  icon: 'sparkles' | 'calculator' | 'shieldCheck' | 'repeat' | 'messageCircle';
  gradientClass: string;
}

export interface EstimatorService {
  id: string;
  name: string;
  unitLabel: string;
  basePrice: number;
  minQty: number;
  maxQty: number;
  defaultQty: number;
}

export const LANDING_LINKS = {
  customerWeb: 'https://greenhouse-customer.vercel.app',
  customerBooking: 'https://greenhouse-customer.vercel.app/booking',
  adminPortal: 'https://greenhouse-admin-portal.vercel.app',
  apiHealth: 'https://greenhouse-api-chb9.onrender.com/api/v1/health',
  hotlineTel: 'tel:0365290805',
  hotlineDisplay: '0365 290 805',
  emailHref: 'mailto:greenhouse.service.dn@gmail.com',
  emailDisplay: 'greenhouse.service.dn@gmail.com',
};

export const ORBIT_PILLS: OrbitPillItem[] = [
  {
    id: 'tier',
    label: 'Chọn hạng thợ trước',
    sub: 'Thường ×1,00 · Plus ×1,15 · Premium ×1,30',
    icon: 'award',
    posClass: 'orbit-pos-1',
  },
  {
    id: 'hungarian',
    label: 'Ghép đợt 30 giây',
    sub: 'Thuật toán Hungarian tối ưu khoảng cách & điểm thợ',
    icon: 'radar',
    posClass: 'orbit-pos-2',
  },
  {
    id: 'ai-scan',
    label: 'AI quét ảnh sự cố',
    sub: 'Chụp ảnh hư hỏng — AI gợi ý đúng dịch vụ ngay',
    icon: 'scan',
    tone: 'amber',
    posClass: 'orbit-pos-3',
  },
  {
    id: 'tracking',
    label: 'Bản đồ trực tiếp',
    sub: 'Xem vị trí thợ di chuyển & mở Google Maps',
    icon: 'map',
    posClass: 'orbit-pos-4',
  },
  {
    id: 'escrow',
    label: 'Nghiệm thu mới trả',
    sub: 'Xem ảnh hoàn thành trước khi giải ngân ví',
    icon: 'shield',
    posClass: 'orbit-pos-5',
  },
  {
    id: 'contract',
    label: 'Gói định kỳ hàng tuần',
    sub: 'Tự động lên lịch, tích điểm thành viên Loyalty',
    icon: 'calendar',
    posClass: 'orbit-pos-6',
  },
  {
    id: 'chat',
    label: 'Chat & gọi trong app',
    sub: 'Trao đổi nhanh, bảo mật số điện thoại cá nhân',
    icon: 'message',
    posClass: 'orbit-pos-7',
  },
];

export const PROOF_ITEMS = [
  '100% thợ duyệt e-KYC CCCD',
  'Ghép đợt mỗi 30 giây (Hungarian)',
  'Chọn hạng Thường · Plus · Premium trước khi đặt',
  'Theo dõi lộ trình thời gian thực',
  'Giữ tiền an toàn đến khi nghiệm thu',
  'SOS đổi thợ dự phòng khẩn cấp',
];

export const HERO_STATS = [
  {
    value: '10+',
    target: 10,
    suffix: '+',
    label: 'Dịch vụ gia đình thiết yếu từ dọn dẹp đến điện nước',
  },
  {
    value: '30 giây',
    target: 30,
    suffix: ' giây',
    label: 'Mỗi đợt thuật toán Hungarian tự động ghép thợ tối ưu',
  },
  {
    value: '100%',
    target: 100,
    suffix: '%',
    label: 'Thợ nhận việc đã qua xác minh e-KYC hồ sơ thật',
  },
];

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    index: '01 / 04',
    title: 'Chọn hạng thợ rõ ràng ngay từ đầu',
    description:
      'Khách chọn sẵn hạng Thường (×1,00), Plus (×1,15 · từ 60 điểm) hoặc Premium (×1,30 · từ 80 điểm) trước khi đăng — giá chốt minh bạch ngay trên màn đặt việc.',
    tag: 'Chốt giá theo hạng đã chọn',
    tagIcon: 'award',
  },
  {
    index: '02 / 04',
    title: 'Ghép thợ thông minh mỗi 30 giây',
    description:
      'Chỉ những thợ đạt ngưỡng hạng và đang online mới thấy đơn. Khi thợ bấm nhận việc, hệ thống chạy thuật toán Hungarian mỗi 30 giây để gán thợ tối ưu, không trùng lặp.',
    tag: 'Thuật toán Hungarian 30s',
    tagIcon: 'radar',
  },
  {
    index: '03 / 04',
    title: 'Chụp ảnh sự cố, AI đoán đúng việc',
    description:
      'Không biết gọi đúng tên sự cố điện nước hay thiết bị? Chỉ cần chụp ảnh tại nhà — AI nhận diện tình trạng, gợi ý dịch vụ và ước tính chi phí ngay lập tức.',
    tag: 'Trợ lý thị giác AI',
    tagIcon: 'scan',
  },
  {
    index: '04 / 04',
    title: 'Theo dõi GPS & SOS đổi người tức thì',
    description:
      'Xem thợ di chuyển trực tiếp trên bản đồ đến tận cửa. Nếu thợ bận đột xuất, kích hoạt luồng SOS dự phòng để tìm thợ thay thế ngay mà vẫn bảo toàn tiền giữ hộ.',
    tag: 'Giữ tiền an toàn & SOS',
    tagIcon: 'map',
  },
];

export const MORE_UTILITY_CARDS: GradientUtilityCard[] = [
  {
    id: 'services',
    title: '10+ dịch vụ trọn vẹn',
    description:
      'Từ giúp việc theo giờ, tổng vệ sinh, nấu ăn, chăm sóc người lớn tuổi & trẻ nhỏ đến sửa điện, ống nước, chuyển nhà.',
    icon: 'sparkles',
    gradientClass: 'card-grad-emerald',
  },
  {
    id: 'pricing',
    title: 'Tính giá minh bạch từng đồng',
    description:
      'Giá hiển thị = giá gốc × hệ số hạng bạn chọn + phụ thu khoảng cách (miễn phí 2 km đầu tiên). Không phát sinh bất ngờ.',
    badge: 'Công thức niêm yết',
    icon: 'calculator',
    gradientClass: 'card-grad-amber',
  },
  {
    id: 'acceptance',
    title: 'Nghiệm thu ảnh mới thanh toán',
    description:
      'Thợ tải ảnh sau khi hoàn thành, bạn kiểm tra hài lòng và xác nhận nghiệm thu thì hệ thống mới giải ngân cho thợ.',
    icon: 'shieldCheck',
    gradientClass: 'card-grad-teal',
  },
  {
    id: 'loyalty',
    title: 'Đặt định kỳ & tích điểm Loyalty',
    description:
      'Lên lịch dọn dẹp hàng tuần hoặc hợp đồng tháng cố định, nhận hoàn điểm thưởng và voucher ưu đãi sau mỗi đơn hoàn thành.',
    icon: 'repeat',
    gradientClass: 'card-grad-indigo',
  },
  {
    id: 'chat',
    title: 'Chat & gọi điện bảo mật',
    description:
      'Nhắn tin, gửi ảnh hiện trạng và gọi trực tiếp ngay trong ứng dụng GreenHouse mà không lộ số điện thoại cá nhân.',
    icon: 'messageCircle',
    gradientClass: 'card-grad-rose',
  },
];

export const HOW_STEPS = [
  {
    step: '1',
    title: 'Chọn dịch vụ & hạng thợ',
    description:
      'Chọn việc cần làm, giờ hẹn và hạng Thường / Plus / Premium — xem ngay mức giá dự kiến.',
    icon: 'award' as const,
  },
  {
    step: '2',
    title: 'Hệ thống ghép thợ sau 30 giây',
    description:
      'Thuật toán Hungarian đối chiếu vị trí, điểm đánh giá và tỷ lệ hoàn thành để chốt thợ phù hợp nhất.',
    icon: 'radar' as const,
  },
  {
    step: '3',
    title: 'Theo dõi & nghiệm thu an toàn',
    description:
      'Theo dõi thợ trên bản đồ, kiểm tra ảnh hoàn thành và đánh giá chất lượng ngay sau khi xong việc.',
    icon: 'shieldCheck' as const,
  },
];

export const ESTIMATOR_SERVICES: EstimatorService[] = [
  {
    id: 'hourly',
    name: 'Giúp việc theo giờ',
    unitLabel: 'giờ',
    basePrice: 75000,
    minQty: 1,
    maxQty: 6,
    defaultQty: 2,
  },
  {
    id: 'deep-clean',
    name: 'Tổng vệ sinh nhà cửa',
    unitLabel: 'giờ',
    basePrice: 120000,
    minQty: 2,
    maxQty: 6,
    defaultQty: 3,
  },
  {
    id: 'cooking',
    name: 'Nấu ăn gia đình',
    unitLabel: 'buổi',
    basePrice: 110000,
    minQty: 1,
    maxQty: 3,
    defaultQty: 1,
  },
  {
    id: 'electrical',
    name: 'Sửa điện gia dụng',
    unitLabel: 'hạng mục',
    basePrice: 130000,
    minQty: 1,
    maxQty: 4,
    defaultQty: 1,
  },
  {
    id: 'plumbing',
    name: 'Sửa ống nước',
    unitLabel: 'hạng mục',
    basePrice: 140000,
    minQty: 1,
    maxQty: 4,
    defaultQty: 1,
  },
  {
    id: 'elder-care',
    name: 'Chăm sóc người già & Trẻ nhỏ',
    unitLabel: 'giờ',
    basePrice: 95000,
    minQty: 2,
    maxQty: 8,
    defaultQty: 3,
  },
];

export const ESTIMATOR_TIERS = [
  {
    key: 'standard' as const,
    name: 'Thường',
    multiplier: 1.0,
    multLabel: '×1,00',
    desc: 'Mọi thợ đã duyệt e-KYC đều nhận được',
  },
  {
    key: 'plus' as const,
    name: 'Plus',
    multiplier: 1.15,
    multLabel: '×1,15',
    desc: 'Thợ đạt từ 60 điểm hiệu suất trở lên',
  },
  {
    key: 'premium' as const,
    name: 'Premium',
    multiplier: 1.3,
    multLabel: '×1,30',
    desc: 'Thợ xuất sắc từ 80 điểm trở lên',
  },
];

export const SAFETY_PILLARS = [
  {
    title: 'Xác thực e-KYC CCCD 100%',
    description:
      'Mọi thợ muốn bật trạng thái trực tuyến và nhận đơn đều phải nộp ảnh CCCD hai mặt, ảnh chân dung selfie và được admin phê duyệt.',
    icon: 'userCheck' as const,
  },
  {
    title: 'Giữ tiền bảo vệ đến lúc nghiệm thu',
    description:
      'Thanh toán được giữ an toàn trong hệ thống. Chỉ khi thợ hoàn tất công việc kèm ảnh bàn giao và bạn xác nhận, tiền mới giải ngân.',
    icon: 'lock' as const,
  },
  {
    title: 'SOS đổi thợ & hỗ trợ tranh chấp',
    description:
      'Khi thợ gặp sự cố khẩn cấp hoặc vắng mặt, cơ chế SOS dự phòng tự động tìm thợ thay thế gần bạn hoặc hoàn tiền đầy đủ theo quy định.',
    icon: 'lifeBuoy' as const,
  },
];

export const FAQ_ITEMS = [
  {
    q: 'Khách chọn hạng thợ trước rồi mới ghép thì khác gì trước đây?',
    a: 'Bạn không phải chờ nhiều thợ gửi báo giá rồi tự chọn nữa. Chỉ cần chọn hạng Thường (×1,00), Plus (×1,15) hoặc Premium (×1,30) ngay lúc đặt — giá chốt theo đúng hạng bạn chọn và hệ thống tự động ghép thợ đủ tiêu chuẩn mỗi 30 giây bằng thuật toán Hungarian.',
  },
  {
    q: 'Tại sao giá tạm tính trên màn đặt việc vẫn có chữ "Từ"?',
    a: 'Mức "Từ X₫" đã nhân đủ số giờ/hạng mục và hệ số hạng bạn chọn. Phần phụ thu quãng đường (2.000đ/km sau 2 km đầu tiên miễn phí) chỉ được tính chính xác sau khi hệ thống xác định vị trí thợ được ghép cho đơn.',
  },
  {
    q: 'Nếu đặt hạng Premium mà gần nhà không có thợ Premium đang online thì sao?',
    a: 'Trước khi đăng đơn, ứng dụng tự kiểm tra số thợ online đạt hạng gần khu vực bạn. Nếu tạm thời chưa có thợ đúng hạng đó, app sẽ cảnh báo để bạn chọn [Đổi hạng] hoặc [Vẫn đăng] chờ thợ online.',
  },
  {
    q: 'Thợ có đảm bảo danh tính thật trước khi đến nhà không?',
    a: 'Có. Cổng kiểm tra e-KYC trên server bắt buộc thợ phải được duyệt hồ sơ CCCD & chân dung mới được nhận bất kỳ đơn nào hoặc nhận SOS dự phòng.',
  },
  {
    q: 'Tôi dùng trực tiếp trên Web hay phải cài app Android?',
    a: 'Bạn có thể dùng ngay phiên bản Web Khách hàng (PWA tối ưu cho cả máy tính và điện thoại) không cần cài đặt, hoặc tải trực tiếp ứng dụng GreenHouse Android hỗ trợ thông báo đẩy đầy đủ.',
  },
];
