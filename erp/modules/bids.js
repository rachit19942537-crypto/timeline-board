// The bidding screens moved into the project module: a bidding job is a project (migration 0017, "โครงการกับงาน
// ประมูลคืออันเดียวกัน"). This module only keeps the old addresses working (bookmarks, links in old chatbot answers):
//   #/bids/analysis        → #/projects/analysis   (ภาพรวมโครงการ, erp/modules/project-analysis.js)
//   #/bids/list            → #/projects/list       (รายการโครงการ)
//   #/bids/list/<bid id>   → #/projects/list/<bid id>: the project page finds the project made from that bid
//                            (erp_projects.bid_id) and opens it.
// An account that has the old entry "งานประมูล" hidden (menu key bids/analysis) cannot open either address, as before.
export default {
  id: 'bids',
  title: 'โครงการ',
  icon: 'flag',
  order: 11,
  pages: [
    { id: 'analysis', title: 'ภาพรวมโครงการ', redirect: 'projects/analysis' },
    { id: 'list', title: 'รายการโครงการ', redirect: 'projects/list' },
  ],
};
