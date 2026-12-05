import { useEffect, useMemo, useRef, useState } from "react";
import type Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import {
  Arrow,
  Circle,
  Ellipse,
  Group,
  Image as KImage,
  Label,
  Layer,
  Rect,
  Stage,
  Tag,
  Text,
  Transformer,
} from "react-konva";
import type { ImageDoc } from "../image-input/loadImage";
import { contrastText } from "./color";
import { normalizeCrop } from "./crop";
import { boxFromPoints, clamp, clampPoint, clipBox, zoomAt, type Box, type Point, type Viewport } from "./geometry";
import { createAnnotation, type Annotation, type DrawStyle, type Tool } from "./model";
import { pixelatedCanvas } from "./mosaic";

const FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

interface Props {
  doc: ImageDoc;
  annotations: Annotation[];
  selectedId: string | null;
  tool: Tool;
  style: DrawStyle;
  viewport: Viewport;
  showOriginal: boolean;
  stageRef: React.RefObject<Konva.Stage | null>;
  onViewportChange: (v: Viewport) => void;
  onContainerSize: (s: { width: number; height: number }) => void;
  onSelect: (id: string | null) => void;
  onAdd: (a: Annotation) => void;
  onChange: (id: string, patch: Partial<Annotation>) => void;
  /** 현재 자르기 영역(없으면 null). 영역 밖은 어둡게 표시만 하고 내보내기에서 빠진다. */
  crop: Box | null;
  onCrop: (box: Box) => void;
}

const r = Math.round;

export function EditorCanvas(props: Props) {
  const { doc, annotations, selectedId, tool, style, viewport, showOriginal, stageRef } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<Annotation | null>(null);
  const draftRef = useRef<{ start: Point; ann: Annotation } | null>(null);
  const cropStartRef = useRef<Point | null>(null);
  const [cropDraft, setCropDraft] = useState<Box | null>(null);
  const mosaicSource = useMemo(() => pixelatedCanvas(doc.element), [doc.element]);
  const interactive = tool === "select" && !showOriginal;

  // track container size
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const s = { width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) };
      setSize(s);
      props.onContainerSize(s);
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = annotations.find((a) => a.id === selectedId) ?? null;

  // attach transformer
  useEffect(() => {
    const tr = trRef.current;
    if (!tr) return;
    if (!selected || selected.kind === "arrow" || !interactive) {
      tr.nodes([]);
    } else {
      const node = tr.getStage()?.findOne("#" + selected.id);
      tr.nodes(node ? [node] : []);
    }
    tr.getLayer()?.batchDraw();
  }, [selected, interactive]);

  /** Pointer in image pixels, clamped to the image. */
  const pointer = (): Point | null => {
    const p = stageRef.current?.getRelativePointerPosition();
    return p ? clampPoint(p, doc.width, doc.height) : null;
  };

  const finishDraft = () => {
    const d = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!d) return;
    const a = d.ann;
    const minPx = 4 / viewport.scale;
    if (a.kind === "arrow") {
      if (Math.hypot(a.width, a.height) < minPx * 1.5) return;
      props.onAdd({ ...a, x: r(a.x), y: r(a.y), width: r(a.width), height: r(a.height) });
    } else {
      if (a.width < minPx || a.height < minPx) return;
      const clipped = clipBox(a, doc.width, doc.height);
      if (!clipped) return;
      props.onAdd({ ...a, x: r(clipped.x), y: r(clipped.y), width: r(clipped.width), height: r(clipped.height) });
    }
    props.onSelect(a.id);
  };

  const finishCrop = () => {
    const start = cropStartRef.current;
    const box = cropDraft;
    cropStartRef.current = null;
    setCropDraft(null);
    if (!start || !box) return;
    const c = normalizeCrop(box, doc.width, doc.height);
    if (c) props.onCrop(c);
  };

  useEffect(() => {
    const up = () => {
      if (draftRef.current) finishDraft();
      if (cropStartRef.current) finishCrop();
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  });

  const onMouseDown = (e: KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0) return;
    const stage = e.target.getStage();
    if (tool === "select") {
      if (e.target === stage || e.target.name() === "base-image") props.onSelect(null);
      return;
    }
    if (showOriginal) return;
    const p = pointer();
    if (!p) return;
    if (tool === "crop") {
      cropStartRef.current = p;
      setCropDraft({ x: p.x, y: p.y, width: 0, height: 0 });
      return;
    }
    if (tool === "text" || tool === "number") {
      const a = createAnnotation(tool, { x: r(p.x), y: r(p.y) }, style, annotations);
      if (a.kind === "number") {
        // keep the whole badge inside the image, not just its center
        a.x = r(clamp(a.x, 0, Math.max(0, doc.width - a.width)));
        a.y = r(clamp(a.y, 0, Math.max(0, doc.height - a.height)));
      }
      props.onAdd(a);
      props.onSelect(a.id);
      return;
    }
    const ann = createAnnotation(tool, { x: p.x, y: p.y }, style, annotations);
    draftRef.current = { start: p, ann };
    setDraft(ann);
  };

  const onMouseMove = () => {
    if (cropStartRef.current) {
      const p = pointer();
      if (p) setCropDraft(boxFromPoints(cropStartRef.current, p));
      return;
    }
    const d = draftRef.current;
    if (!d) return;
    const p = pointer();
    if (!p) return;
    const ann =
      d.ann.kind === "arrow"
        ? { ...d.ann, width: p.x - d.start.x, height: p.y - d.start.y }
        : { ...d.ann, ...boxFromPoints(d.start, p) };
    d.ann = ann;
    setDraft(ann);
  };

  const onWheel = (e: KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const anchor = e.target.getStage()?.getPointerPosition();
    if (!anchor) return;
    const factor = e.evt.deltaY < 0 ? 1.1 : 1 / 1.1;
    props.onViewportChange(zoomAt(viewport, anchor, viewport.scale * factor));
  };

  const onStageDragEnd = (e: KonvaEventObject<DragEvent>) => {
    const stage = e.target.getStage();
    if (e.target !== stage || !stage) return;
    props.onViewportChange({ scale: viewport.scale, x: stage.x(), y: stage.y() });
  };

  const cursor = tool === "select" ? "default" : "crosshair";
  const keepRatio = selected?.kind === "text" || selected?.kind === "number";

  return (
    <div
      ref={containerRef}
      className="canvas-bg relative h-full w-full overflow-hidden"
      style={{ cursor }}
      data-testid="editor-canvas"
    >
      {size.width > 0 && (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          scaleX={viewport.scale}
          scaleY={viewport.scale}
          x={viewport.x}
          y={viewport.y}
          draggable={tool === "select"}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={() => {
            if (draftRef.current) finishDraft();
            if (cropStartRef.current) finishCrop();
          }}
          onWheel={onWheel}
          onDragEnd={onStageDragEnd}
        >
          <Layer>
            <KImage name="base-image" image={doc.element} width={doc.width} height={doc.height} />
          </Layer>
          <Layer name="annotation-layer" visible={!showOriginal}>
            {annotations.map((a) => (
              <AnnotationShape
                key={a.id}
                a={a}
                scale={viewport.scale}
                mosaicSource={mosaicSource}
                interactive={interactive}
                selected={a.id === selectedId}
                onSelect={props.onSelect}
                onChange={props.onChange}
              />
            ))}
            {draft && (
              <AnnotationShape
                a={draft}
                scale={viewport.scale}
                mosaicSource={mosaicSource}
                interactive={false}
                selected={false}
                onSelect={() => {}}
                onChange={() => {}}
              />
            )}
            <Transformer
              ref={trRef}
              name="ui-helper"
              rotateEnabled={false}
              flipEnabled={false}
              ignoreStroke
              keepRatio={keepRatio}
              enabledAnchors={
                keepRatio
                  ? ["top-left", "top-right", "bottom-left", "bottom-right"]
                  : undefined
              }
              anchorSize={9}
              borderStroke="#3b82f6"
              anchorStroke="#3b82f6"
              boundBoxFunc={(oldBox, newBox) => (newBox.width < 4 || newBox.height < 4 ? oldBox : newBox)}
            />
          </Layer>
          <CropOverlay crop={cropDraft ?? props.crop} imgW={doc.width} imgH={doc.height} scale={viewport.scale} drafting={!!cropDraft} />
        </Stage>
      )}
    </div>
  );
}

interface ShapeProps {
  a: Annotation;
  scale: number;
  mosaicSource: HTMLCanvasElement;
  interactive: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
  onChange: (id: string, patch: Partial<Annotation>) => void;
}

function AnnotationShape({ a, scale, mosaicSource, interactive, selected, onSelect, onChange }: ShapeProps) {
  const hit = Math.max(a.strokeWidth, 12 / scale);

  const onDragMove = (e: KonvaEventObject<DragEvent>) => {
    if (e.target !== e.currentTarget || a.kind !== "mosaic") return;
    const g = e.target as unknown as Konva.Group;
    g.findOne<Konva.Image>(".mosaic-img")?.crop({ x: g.x(), y: g.y(), width: a.width, height: a.height });
  };

  const onDragEnd = (e: KonvaEventObject<DragEvent>) => {
    if (e.target !== e.currentTarget) return;
    onChange(a.id, { x: r(e.target.x()), y: r(e.target.y()) });
  };

  const onTransformEnd = (e: KonvaEventObject<Event>) => {
    const node = e.target;
    const sx = node.scaleX();
    const sy = node.scaleY();
    node.scaleX(1);
    node.scaleY(1);
    const x = r(node.x());
    const y = r(node.y());
    if (a.kind === "text") {
      onChange(a.id, { x, y, fontSize: Math.max(6, r(a.fontSize * sy)) });
    } else if (a.kind === "number") {
      const s = Math.max(8, r(a.width * sx));
      onChange(a.id, { x, y, width: s, height: s, fontSize: Math.max(6, r(a.fontSize * sx)) });
    } else {
      onChange(a.id, { x, y, width: Math.max(2, r(a.width * sx)), height: Math.max(2, r(a.height * sy)) });
    }
  };

  const group = {
    id: a.id,
    name: "annotation",
    x: a.x,
    y: a.y,
    draggable: interactive,
    listening: interactive,
    onMouseDown: (e: KonvaEventObject<MouseEvent>) => {
      if (!interactive) return;
      e.cancelBubble = true;
      onSelect(a.id);
    },
    onDragMove,
    onDragEnd,
    onTransformEnd,
  };

  switch (a.kind) {
    case "rect":
      return (
        <Group {...group}>
          <Rect width={a.width} height={a.height} stroke={a.color} strokeWidth={a.strokeWidth} hitStrokeWidth={hit} />
        </Group>
      );
    case "ellipse":
      return (
        <Group {...group}>
          <Ellipse
            x={a.width / 2}
            y={a.height / 2}
            radiusX={a.width / 2}
            radiusY={a.height / 2}
            stroke={a.color}
            strokeWidth={a.strokeWidth}
            hitStrokeWidth={hit}
          />
        </Group>
      );
    case "highlight":
      return (
        <Group {...group}>
          <Rect width={a.width} height={a.height} fill={a.color} opacity={0.35} />
        </Group>
      );
    case "mask":
      return (
        <Group {...group}>
          <Rect width={a.width} height={a.height} fill={a.color} />
        </Group>
      );
    case "mosaic":
      return (
        <Group {...group}>
          <KImage
            name="mosaic-img"
            image={mosaicSource}
            width={a.width}
            height={a.height}
            crop={{ x: a.x, y: a.y, width: Math.max(1, a.width), height: Math.max(1, a.height) }}
          />
        </Group>
      );
    case "arrow": {
      const head = Math.max(8, a.strokeWidth * 3.5);
      const handle = 7 / scale;
      const handleProps = {
        name: "ui-helper",
        radius: handle,
        fill: "#ffffff",
        stroke: "#3b82f6",
        strokeWidth: 2 / scale,
        draggable: true,
      };
      const moveHandle = (which: "tail" | "head") => (e: KonvaEventObject<DragEvent>) => {
        e.cancelBubble = true;
        const hx = e.target.x();
        const hy = e.target.y();
        const arrow = e.target.getParent()?.findOne<Konva.Arrow>("Arrow");
        arrow?.points(which === "tail" ? [hx, hy, a.width, a.height] : [0, 0, hx, hy]);
      };
      const endHandle = (which: "tail" | "head") => (e: KonvaEventObject<DragEvent>) => {
        e.cancelBubble = true;
        const hx = r(e.target.x());
        const hy = r(e.target.y());
        if (which === "tail") onChange(a.id, { x: a.x + hx, y: a.y + hy, width: a.width - hx, height: a.height - hy });
        else onChange(a.id, { width: hx, height: hy });
      };
      const geomKey = `${a.x},${a.y},${a.width},${a.height}`;
      return (
        <Group {...group}>
          <Arrow
            points={[0, 0, a.width, a.height]}
            stroke={a.color}
            fill={a.color}
            strokeWidth={a.strokeWidth}
            pointerLength={head}
            pointerWidth={head}
            lineCap="round"
            lineJoin="round"
            hitStrokeWidth={hit}
          />
          {selected && interactive && (
            <>
              <Circle key={"t" + geomKey} {...handleProps} x={0} y={0} onDragMove={moveHandle("tail")} onDragEnd={endHandle("tail")} />
              <Circle key={"h" + geomKey} {...handleProps} x={a.width} y={a.height} onDragMove={moveHandle("head")} onDragEnd={endHandle("head")} />
            </>
          )}
        </Group>
      );
    }
    case "text":
      return (
        <Group {...group}>
          <Label>
            <Tag fill={a.color} cornerRadius={Math.round(a.fontSize * 0.2)} />
            <Text
              text={a.text || " "}
              fontSize={a.fontSize}
              fontFamily={FONT}
              fill={contrastText(a.color)}
              padding={Math.round(a.fontSize * 0.35)}
              lineHeight={1.25}
            />
          </Label>
        </Group>
      );
    case "number": {
      const s = a.width;
      return (
        <Group {...group}>
          <Circle x={s / 2} y={s / 2} radius={s / 2} fill={a.color} stroke="#ffffff" strokeWidth={Math.max(2, s / 12)} />
          <Text
            width={s}
            height={s}
            text={String(a.number ?? "")}
            align="center"
            verticalAlign="middle"
            fontSize={a.fontSize}
            fontStyle="bold"
            fontFamily={FONT}
            fill={contrastText(a.color)}
          />
        </Group>
      );
    }
  }
}

/** 자르기 영역 밖을 어둡게. ui-helper 레이어라 내보내기에는 들어가지 않는다. */
function CropOverlay({ crop, imgW, imgH, scale, drafting }: { crop: Box | null; imgW: number; imgH: number; scale: number; drafting: boolean }) {
  if (!crop) return null;
  const shade = "rgba(15, 23, 42, 0.55)";
  const { x, y, width: w, height: h } = crop;
  return (
    <Layer name="ui-helper" listening={false}>
      <Rect x={0} y={0} width={imgW} height={y} fill={shade} />
      <Rect x={0} y={y + h} width={imgW} height={imgH - y - h} fill={shade} />
      <Rect x={0} y={y} width={x} height={h} fill={shade} />
      <Rect x={x + w} y={y} width={imgW - x - w} height={h} fill={shade} />
      <Rect x={x} y={y} width={w} height={h} stroke={drafting ? "#f59e0b" : "#ffffff"} strokeWidth={2 / scale} dash={[8 / scale, 6 / scale]} />
    </Layer>
  );
}
