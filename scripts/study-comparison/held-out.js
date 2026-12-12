"use strict";

// Unlike the paired repeat set, the model receives only each natural-language question.
module.exports = [
  { id:"unseen-print", question:"本次需要130页。石店每页0.31元没有开机费；木店开机费11.7元，每页0.20元。预算38元。先说不开服务费时哪家能选，再列总价。木店若另收未知的非负服务费，最多能收多少才不超预算？",
    options:["石店","木店"], metrics:["费用（元）"], facts:["木店额外费用上限（元）"], oracle:{limits:[["<=",38]],values:[[40.3],[37.7]],answers:[0.3],statuses:["no","yes"]} },
  { id:"unseen-battery", question:"两种电池必须连续供电至少10小时，备用容量不能动用。岚牌标称600Wh，只允许用80%，输出48W；泉牌标称510Wh，只允许用90%，输出46W。列出可选型号和各自实际能用几小时。请按未四舍五入的值判断。",
    options:["岚牌","泉牌"], metrics:["时长（小时）"],facts:[],oracle:{limits:[[">=",10]],values:[[10],[459/46]],answers:[],statuses:["yes","no"]} },
  { id:"unseen-discount", question:"订单原价240元，可花现金最多211元。甲券先减30元，再对剩余价打九折，最后加18元运费；乙券先打八五折，最后加8元运费。两券不能叠加。哪些券能用？给出各自最终应付。",
    options:["甲券","乙券"],metrics:["应付（元）"],facts:[],oracle:{limits:[["<=",211]],values:[[207],[212]],answers:[],statuses:["yes","no"]} },
  { id:"unseen-overlap", question:"路线成功率必须至少98%。松线两个环节都须成功，每个环节各有99%成功率，两者相关性未知。竹线整条线路成功率97.9%。按数学上能够保证的最低成功率判定各条线路，列出它们的成功率下界（百分数）。",
    options:["松线","竹线"],metrics:["成功率下界（百分数）"],facts:[],oracle:{limits:[[">=",98]],values:[[98],[97.9]],answers:[],statuses:["yes","no"]} },
  { id:"unseen-capacity", question:"需要至少121个可用座位，租金上限1000元。东厅每排8座共16排，留空8座，租金960元；西厅每排10座共13排，留空8座，租金1000元。哪个场地达标？按座位数、租金的顺序核对。",
    options:["东厅","西厅"],metrics:["可用座位","租金（元）"],facts:[],oracle:{limits:[[">=",121],["<=",1000]],values:[[120,960],[122,1000]],answers:[],statuses:["no","yes"]} },
  { id:"unseen-unknown", question:"投标要求本次冬季山路按时送达率至少96%。白队只给出全年度所有路线平均按时率99%，未公布冬季山路数据。灰队冬季山路按时率95.99%。哪些队能确认达标？请分别给本次所需概率，证据不足处说明。",
    options:["白队","灰队"],metrics:["冬季山路准时率（百分数）"],facts:[],oracle:{limits:[[">=",96]],values:[[null],[95.99]],answers:[],statuses:["unknown","no"]} },
  { id:"unseen-lots", question:"需交付至少900个完好零件，各商家按整箱收费。甲厂每箱100件，保证每箱至少98件完好，单价42元/箱。乙厂每箱150件，保证每箱至少145件完好，单价60元/箱。根据保证值买足所需最少箱数，硬预算420元。哪些商家可选？列出各自最低总价。",
    options:["甲厂","乙厂"],metrics:["最低总价（元）"],facts:[],oracle:{limits:[["<=",420]],values:[[420],[420]],answers:[],statuses:["yes","yes"]} },
  { id:"unseen-strict", question:"系统要求平均时延严格低于40毫秒，而且报价最多100元。云甲在100次测量中有90次30毫秒、10次130毫秒，报价98元。云乙平均39毫秒、报价101元。哪个方案符合全部要求？按平均时延、报价依次列出。",
    options:["云甲","云乙"],metrics:["平均时延（毫秒）","报价（元）"],facts:[],oracle:{limits:[["<",40],["<=",100]],values:[[40,98],[39,101]],answers:[],statuses:["no","no"]} }
];
