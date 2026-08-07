;;; Route A: deliberately indiscriminate full-linework conversion.
;;; This is a falsification test, not a production wall extraction.
(vl-load-com)

(defun mon:ensure-layer (name color /)
  (if (not (tblsearch "LAYER" name))
    (vl-cmdf "_.-LAYER" "_New" name "_Color" color name "")
  )
)

(defun mon:add-wall (layer p1 p2 height / wall result)
  (if (> (distance p1 p2) 1.0)
    (progn
      (setvar "CLAYER" layer)
      (setq result
        (vl-catch-all-apply
          '(lambda ()
             (vl-cmdf "_.WALLADD"
               "_Width" 200
               "_Height" height
               "_Justify" "_Center"
               p1 p2 ""
             )
           )
        )
      )
      (if (vl-catch-all-error-p result)
        nil
        (progn
          (setq wall (vlax-ename->vla-object (entlast)))
          (vla-put-Layer wall layer)
          T
        )
      )
    )
    nil
  )
)

(defun mon:write-sentinel (path route source-count wall-count failed-count / f)
  (setq f (open path "w"))
  (write-line "status=complete" f)
  (write-line (strcat "route=" route) f)
  (write-line (strcat "source_count=" (itoa source-count)) f)
  (write-line (strcat "wall_count=" (itoa wall-count)) f)
  (write-line (strcat "failed_count=" (itoa failed-count)) f)
  (close f)
)

(defun mon:bbox-intersects (obj minx miny maxx maxy / lo hi result)
  (setq result (vl-catch-all-apply 'vla-GetBoundingBox (list obj 'lo 'hi)))
  (if (vl-catch-all-error-p result)
    nil
    (progn
      (setq lo (vlax-safearray->list lo))
      (setq hi (vlax-safearray->list hi))
      (and
        (>= (nth 0 hi) minx)
        (<= (nth 0 lo) maxx)
        (>= (nth 1 hi) miny)
        (<= (nth 1 lo) maxy)
      )
    )
  )
)

(defun mon:convert-curve (ename layer height / obj kind start end i p1 p2 created failed step)
  (setq obj (vlax-ename->vla-object ename))
  (setq kind (vla-get-ObjectName obj))
  (setq created 0 failed 0)
  (if (= kind "AcDbLine")
    (progn
      (setq p1 (vlax-curve-getStartPoint obj))
      (setq p2 (vlax-curve-getEndPoint obj))
      (if (mon:add-wall layer p1 p2 height)
        (setq created 1)
        (setq failed 1)
      )
    )
    (progn
      (setq start (fix (vlax-curve-getStartParam obj)))
      (setq end (vlax-curve-getEndParam obj))
      ;; Straight polylines use one wall per segment. Curves and circles
      ;; are deliberately tessellated, which makes Route A's noise visible.
      (if (or (= kind "AcDbArc") (= kind "AcDbCircle"))
        (setq step (/ (- end start) 24.0))
        (setq step 1.0)
      )
      (setq i start)
      (while (< i (- end 0.000001))
        (setq p1 (vlax-curve-getPointAtParam obj i))
        (setq p2 (vlax-curve-getPointAtParam obj (min end (+ i step))))
        (if (and p1 p2 (mon:add-wall layer p1 p2 height))
          (setq created (1+ created))
          (setq failed (1+ failed))
        )
        (setq i (+ i step))
      )
    )
  )
  (list created failed)
)

(defun c:MONROUTEA (/ oldecho oldlayer oldtile ss i en obj counts created failed result doc)
  (setq oldecho (getvar "CMDECHO"))
  (setq oldlayer (getvar "CLAYER"))
  (setq oldtile (getvar "TILEMODE"))
  (setvar "CMDECHO" 0)
  (setvar "TILEMODE" 1)
  (mon:ensure-layer "MON-AEC-A-ALL-LINEWORK" "30")
  (vl-cmdf "_.UNDO" "_Begin")
  (setq ss (ssget "_X" '((0 . "LINE,LWPOLYLINE,POLYLINE,ARC,CIRCLE"))))
  (setq i 0 counts 0 created 0 failed 0)
  (if ss
    (while (< i (sslength ss))
      (setq en (ssname ss i))
      (setq obj (vlax-ename->vla-object en))
      (if (mon:bbox-intersects obj 17820 22990 91080 96250)
        (progn
          (setq counts (1+ counts))
          (setq result (mon:convert-curve en "MON-AEC-A-ALL-LINEWORK" 2800))
          (setq created (+ created (car result)))
          (setq failed (+ failed (cadr result)))
        )
      )
      (setq i (1+ i))
    )
  )
  (vl-cmdf "_.UNDO" "_End")
  (setvar "CLAYER" oldlayer)
  (setq doc (vla-get-ActiveDocument (vlax-get-acad-object)))
  (vla-SaveAs doc "C:/Users/32077/.codex/worktrees/4371/监控管理max-shell/building_model/research/4f-authority-rebuild/architecture-comparison/results/T1_4F_ROUTE_A_FULL_SELECT_AEC_WALLS.dwg")
  (mon:write-sentinel "C:/Users/32077/.codex/worktrees/4371/监控管理max-shell/building_model/research/4f-authority-rebuild/architecture-comparison/results/route-a-complete.txt" "A_FULL_SELECT" counts created failed)
  (princ (strcat "\nMON_ROUTE_A_SOURCE_COUNT=" (itoa counts)))
  (princ (strcat "\nMON_ROUTE_A_WALL_COUNT=" (itoa created)))
  (princ (strcat "\nMON_ROUTE_A_FAILED_COUNT=" (itoa failed)))
  (princ "\nMONROUTEA complete.")
  (princ)
)

(princ "\nRun MONROUTEA: convert every eligible object in bbox 17820,22990 to 91080,96250.")
(princ)
