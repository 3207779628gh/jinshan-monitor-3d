/* 园区6栋楼体块数据: 真实宽高比+楼层数+在线相机数
   布局(图二): 上排 8/9/1, 下排 5/3/2
   floors_list_ref 指向 data.jsx 里的 FLOORS_T* 数组, campus.jsx 运行时取楼层 */
window.CAMPUS = {
  "buildings": [
    {"id":"B8","name":"8号楼","plan_id":"T6","use":"公寓酒店","floors":15,"w_ratio":2.35,"cam_total":201,"role":"上左","floors_list_ref":"FLOORS_T6","footprint":[[-1.175,-0.5],[1.175,-0.5],[1.175,0.5],[-1.175,0.5]]},
    {"id":"B9","name":"9号楼","plan_id":"T3","use":"食堂","floors":4,"w_ratio":0.83,"cam_total":210,"role":"上中","floors_list_ref":"FLOORS_T3","footprint":[[-0.415,-0.5],[0.415,-0.5],[0.415,0.5],[-0.415,0.5]]},
    {"id":"B1","name":"1号楼","plan_id":"T1","use":"办公","floors":5,"w_ratio":1.42,"cam_total":95,"role":"上右","floors_list_ref":"FLOORS_T1","footprint":[[-0.71,-0.5],[0.71,-0.5],[0.71,0.5],[-0.71,0.5]]},
    {"id":"B5","name":"5号楼","plan_id":"P1","use":"办公","floors":5,"w_ratio":0.93,"cam_total":467,"role":"下左","floors_list_ref":"FLOORS_P1","footprint":[[-0.465,-0.5],[0.465,-0.5],[0.465,0.5],[-0.465,0.5]]},
    {"id":"B3","name":"3号楼","plan_id":"T?","use":"办公","floors":4,"w_ratio":1.0,"cam_total":0,"role":"下中","floors_list_ref":null,"footprint":[[-0.5,-0.5],[0.5,-0.5],[0.5,0.5],[-0.5,0.5]]},
    {"id":"B2","name":"2号楼","plan_id":"T4","use":"酒店","floors":6,"w_ratio":1.0,"cam_total":0,"role":"下右","floors_list_ref":"FLOORS_T4","footprint":[[-0.5,-0.5],[0.5,-0.5],[0.5,0.5],[-0.5,0.5]]}
  ]
};
